use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    AppHandle, Manager, State, WebviewWindowBuilder,
    menu::{Menu, MenuItemBuilder, MenuItemKind, PredefinedMenuItem, Submenu},
};

const SOURCE_IDS: [&str; 8] = [
    "claude-code",
    "codex",
    "deepagents",
    "hermes",
    "letta-code",
    "openclaw",
    "openhands",
    "pi",
];
const WORKER_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const WORKER_STDERR_LIMIT: usize = 64 * 1024;
const ORIGINAL_TRAJECTORY_BYTE_LIMIT: usize = 4 * 1024 * 1024;
const NEW_WINDOW_MENU_ID: &str = "new-window";
static NEXT_WINDOW_ID: AtomicU64 = AtomicU64::new(1);
// Keep this aligned with trajectory-worker.mjs so migrated entries and worker
// listings share one invalidation boundary.
const NORMALIZER_CACHE_VERSION: u8 = 6;

#[derive(Debug, thiserror::Error)]
enum AppError {
    #[error("{0}")]
    Message(String),
    #[error("Could not read or write the trajectory library: {0}")]
    Io(#[from] std::io::Error),
    #[error("The trajectory library contains invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Could not query the trajectory library: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("Could not open a new Trajectories window: {0}")]
    Window(#[from] tauri::Error),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrajectorySummary {
    id: String,
    source: String,
    path: Option<String>,
    updated_at: Option<String>,
    title: Option<String>,
    size_bytes: Option<u64>,
    sync_error: Option<String>,
    model: Option<String>,
    cwd: Option<String>,
    git_branch: Option<String>,
    parent_id: Option<String>,
    agent_type: Option<String>,
    agent_description: Option<String>,
    spawn_depth: Option<i64>,
    tool_use_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SourceLibrary {
    source: String,
    trajectories: Vec<TrajectorySummary>,
    synced_at: Option<String>,
    complete: bool,
    error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryState {
    version: u8,
    first_launch: bool,
    sources: BTreeMap<String, SourceLibrary>,
    warning: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacySourceLibrary {
    source: String,
    trajectories: Vec<Value>,
    synced_at: Option<String>,
    complete: bool,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyLibraryState {
    version: u8,
    sources: BTreeMap<String, LegacySourceLibrary>,
}

#[derive(Clone)]
struct LibraryStore {
    path: PathBuf,
    warning: Option<String>,
}

impl LibraryStore {
    fn open(path: PathBuf, legacy_path: PathBuf) -> Result<Self, AppError> {
        let mut warning = None;
        if let Err(error) = initialize_database(&path) {
            if path.exists() && recoverable_database_error(&error) {
                let recovered = corrupt_path(&path);
                fs::rename(&path, &recovered)?;
                for suffix in ["-wal", "-shm"] {
                    let companion = PathBuf::from(format!("{}{}", path.display(), suffix));
                    if companion.exists() {
                        fs::rename(
                            &companion,
                            PathBuf::from(format!("{}{}", recovered.display(), suffix)),
                        )?;
                    }
                }
                initialize_database(&path)?;
                warning = Some(format!(
                    "The previous cache was unreadable and was moved to {} ({error})",
                    recovered.display()
                ));
            } else {
                return Err(error);
            }
        }

        let mut store = Self { path, warning };
        if legacy_path.exists() && store.trajectory_count()? == 0 {
            match store.migrate_legacy(&legacy_path) {
                Ok(()) => {
                    if let Err(error) = fs::remove_file(&legacy_path)
                        && error.kind() != std::io::ErrorKind::NotFound
                    {
                        return Err(error.into());
                    }
                }
                Err(error) if recoverable_legacy_error(&error) => {
                    let recovered = corrupt_path(&legacy_path);
                    fs::rename(&legacy_path, &recovered)?;
                    store.warning = Some(format!(
                        "The previous JSON cache could not be migrated and was moved to {} ({error})",
                        recovered.display()
                    ));
                }
                Err(error) => return Err(error),
            }
        }
        Ok(store)
    }

    fn connection(&self) -> Result<Connection, AppError> {
        open_connection(&self.path)
    }

    fn trajectory_count(&self) -> Result<u64, AppError> {
        let connection = self.connection()?;
        Ok(connection.query_row("SELECT COUNT(*) FROM trajectories", [], |row| row.get(0))?)
    }

    fn migrate_legacy(&self, legacy_path: &Path) -> Result<(), AppError> {
        let legacy: LegacyLibraryState =
            serde_json::from_reader(BufReader::new(fs::File::open(legacy_path)?))?;
        if legacy.version != 1 {
            return Err(AppError::Message(format!(
                "Unsupported legacy trajectory cache version {}",
                legacy.version
            )));
        }
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        for (source_id, source) in legacy.sources {
            validate_source(&source_id)?;
            let LegacySourceLibrary {
                source: embedded_source,
                trajectories,
                synced_at,
                complete,
                error,
            } = source;
            if embedded_source != source_id {
                return Err(AppError::Message(format!(
                    "Legacy cache source {:?} did not match key {:?}",
                    embedded_source, source_id
                )));
            }
            for (ordinal, trajectory) in trajectories.into_iter().enumerate() {
                let fingerprint = listing_fingerprint(&trajectory);
                let search_text = value_search_text(&trajectory);
                upsert_trajectory(
                    &transaction,
                    &source_id,
                    &trajectory,
                    ordinal as i64,
                    fingerprint.as_deref(),
                    &search_text,
                )?;
            }
            upsert_source(
                &transaction,
                &source_id,
                synced_at.as_deref(),
                complete,
                error.as_deref(),
            )?;
        }
        transaction.commit()?;
        Ok(())
    }
}

fn initialize_database(path: &Path) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let connection = open_connection(path)?;
    let schema_version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if !matches!(schema_version, 0 | 2 | 3 | 4) {
        return Err(AppError::Message(format!(
            "Unsupported trajectory cache schema version {schema_version}"
        )));
    }
    connection.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS sources (
          source TEXT PRIMARY KEY,
          synced_at TEXT,
          complete INTEGER NOT NULL DEFAULT 0,
          error TEXT
        );
        CREATE TABLE IF NOT EXISTS trajectories (
          source TEXT NOT NULL,
          id TEXT NOT NULL,
          ordinal INTEGER NOT NULL,
          path TEXT,
          updated_at TEXT,
          title TEXT,
          size_bytes INTEGER,
          sync_error TEXT,
          model TEXT,
          cwd TEXT,
          git_branch TEXT,
          parent_id TEXT,
          agent_type TEXT,
          agent_description TEXT,
          spawn_depth INTEGER,
          tool_use_id TEXT,
          fingerprint TEXT,
          trajectory_json TEXT NOT NULL,
          search_text TEXT NOT NULL,
          PRIMARY KEY (source, id)
        );
        CREATE INDEX IF NOT EXISTS trajectories_source_order
          ON trajectories(source, ordinal);
        CREATE VIRTUAL TABLE IF NOT EXISTS trajectory_search USING fts5(
          body,
          tokenize='trigram',
          content='',
          contentless_delete=1
        );
        ",
    )?;
    // Older schemas gain the session-hierarchy columns in place so cached
    // transcripts survive the upgrade. The bumped normalizer cache version
    // re-fingerprints every listing, so the next refresh backfills the new
    // fields.
    if schema_version == 2 {
        connection.execute_batch(
            "
            ALTER TABLE trajectories ADD COLUMN parent_id TEXT;
            ALTER TABLE trajectories ADD COLUMN agent_type TEXT;
            ALTER TABLE trajectories ADD COLUMN agent_description TEXT;
            ALTER TABLE trajectories ADD COLUMN spawn_depth INTEGER;
            ",
        )?;
    }
    if matches!(schema_version, 2 | 3) {
        connection
            .execute_batch("ALTER TABLE trajectories ADD COLUMN tool_use_id TEXT;")?;
    }
    connection.execute_batch("PRAGMA user_version = 4;")?;
    connection.prepare(
        "
        SELECT source, id, ordinal, path, updated_at, title, size_bytes,
               sync_error, model, cwd, git_branch, parent_id, agent_type,
               agent_description, spawn_depth, tool_use_id, fingerprint,
               trajectory_json, search_text
        FROM trajectories
        LIMIT 0
        ",
    )?;
    connection.prepare("SELECT rowid FROM trajectory_search LIMIT 0")?;
    Ok(())
}

fn open_connection(path: &Path) -> Result<Connection, AppError> {
    let connection = Connection::open(path)?;
    connection.busy_timeout(Duration::from_secs(30))?;
    Ok(connection)
}

fn corrupt_path(path: &Path) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("cache");
    path.with_extension(format!("corrupt-{stamp}.{extension}"))
}

fn recoverable_database_error(error: &AppError) -> bool {
    match error {
        AppError::Message(message) => {
            message.starts_with("Unsupported trajectory cache schema version")
        }
        AppError::Sqlite(rusqlite::Error::SqliteFailure(code, message)) => {
            matches!(
                code.code,
                rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase
            ) || message.as_deref().is_some_and(|message| {
                message.contains("malformed database schema")
                    || message.contains("no such column")
                    || message.contains("no such table")
            })
        }
        _ => false,
    }
}

fn recoverable_legacy_error(error: &AppError) -> bool {
    matches!(error, AppError::Json(_) | AppError::Message(_))
}

#[tauri::command]
fn load_library(store: State<'_, LibraryStore>) -> Result<LibraryState, AppError> {
    load_library_state(store.inner())
}

fn load_library_state(store: &LibraryStore) -> Result<LibraryState, AppError> {
    let connection = store.connection()?;
    let mut sources = BTreeMap::new();
    let mut statement =
        connection.prepare("SELECT source FROM sources ORDER BY source COLLATE NOCASE")?;
    let source_ids = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(statement);
    for source in source_ids {
        sources.insert(source.clone(), load_source_library(&connection, &source)?);
    }
    Ok(LibraryState {
        version: 2,
        first_launch: !SOURCE_IDS
            .iter()
            .all(|source| sources.contains_key(*source)),
        sources,
        warning: store.warning.clone(),
    })
}

fn load_source_library(connection: &Connection, source: &str) -> Result<SourceLibrary, AppError> {
    let source_row = connection
        .query_row(
            "SELECT synced_at, complete, error FROM sources WHERE source = ?1",
            [source],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, bool>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()?;
    let (synced_at, complete, error) = source_row.unwrap_or((None, false, None));
    let mut statement = connection.prepare(
        "
        SELECT id, path, updated_at, title, size_bytes, sync_error, model, cwd, git_branch,
               parent_id, agent_type, agent_description, spawn_depth, tool_use_id
        FROM trajectories
        WHERE source = ?1
        ORDER BY ordinal ASC, updated_at DESC, id ASC
        ",
    )?;
    let trajectories = statement
        .query_map([source], |row| {
            let size_bytes = row.get::<_, Option<i64>>(4)?;
            Ok(TrajectorySummary {
                id: row.get(0)?,
                source: source.to_owned(),
                path: row.get(1)?,
                updated_at: row.get(2)?,
                title: row.get(3)?,
                size_bytes: size_bytes.and_then(|value| u64::try_from(value).ok()),
                sync_error: row.get(5)?,
                model: row.get(6)?,
                cwd: row.get(7)?,
                git_branch: row.get(8)?,
                parent_id: row.get(9)?,
                agent_type: row.get(10)?,
                agent_description: row.get(11)?,
                spawn_depth: row.get(12)?,
                tool_use_id: row.get(13)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(SourceLibrary {
        source: source.to_owned(),
        trajectories,
        synced_at,
        complete,
        error,
    })
}

#[tauri::command]
fn load_trajectory(
    store: State<'_, LibraryStore>,
    source: String,
    trajectory_id: String,
) -> Result<Option<Value>, AppError> {
    validate_source(&source)?;
    let connection = store.connection()?;
    let json = connection
        .query_row(
            "SELECT trajectory_json FROM trajectories WHERE source = ?1 AND id = ?2",
            params![source, trajectory_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    json.map(|value| {
        let trajectory: Value = serde_json::from_str(&value)?;
        validate_trajectory_value(&trajectory)?;
        Ok(trajectory)
    })
    .transpose()
}

#[tauri::command]
async fn search_trajectories(
    store: State<'_, LibraryStore>,
    source: String,
    query: String,
) -> Result<Vec<String>, AppError> {
    validate_source(&source)?;
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || search_trajectory_ids(&store, &source, &query))
        .await
        .map_err(|error| AppError::Message(format!("Trajectory search task failed: {error}")))?
}

fn search_trajectory_ids(
    store: &LibraryStore,
    source: &str,
    query: &str,
) -> Result<Vec<String>, AppError> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let connection = store.connection()?;
    if query.chars().count() < 3 {
        // The trigram index cannot match below three characters; fall back to
        // scanning the plain-text search corpus. Raw trajectory JSON is not
        // consulted because its keys and syntax would match every session.
        let mut statement = connection.prepare(
            "
            SELECT id FROM trajectories
            WHERE source = ?1 AND instr(search_text, ?2) > 0
            ORDER BY ordinal
            ",
        )?;
        let rows = statement
            .query_map(params![source, query], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    } else {
        let phrase = format!("\"{}\"", query.replace('"', "\"\""));
        let mut statement = connection.prepare(
            "
            SELECT trajectories.id
            FROM trajectory_search
            JOIN trajectories ON trajectories.rowid = trajectory_search.rowid
            WHERE trajectory_search MATCH ?1 AND trajectories.source = ?2
            ORDER BY trajectories.ordinal
            ",
        )?;
        let rows = statement
            .query_map(params![phrase, source], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }
}

#[tauri::command]
fn load_original_trajectory(
    store: State<'_, LibraryStore>,
    source: String,
    trajectory_id: String,
) -> Result<Option<String>, AppError> {
    validate_source(&source)?;
    Ok(
        original_trajectory_path(store.inner(), &source, &trajectory_id)?
            .and_then(|value| read_original_excerpt(&value, ORIGINAL_TRAJECTORY_BYTE_LIMIT)),
    )
}

/// Native transcripts can reach hundreds of megabytes; reading them whole would
/// hold the entire file in memory and then in the webview DOM. Oversized files
/// are cut at a UTF-8 boundary and end with an explicit truncation notice.
fn read_original_excerpt(path: &Path, limit: usize) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut buffer = Vec::new();
    file.take(limit as u64 + 1).read_to_end(&mut buffer).ok()?;
    if buffer.len() <= limit {
        return String::from_utf8(buffer).ok();
    }
    let total_bytes = fs::metadata(path).map(|metadata| metadata.len()).ok()?;
    buffer.truncate(limit);
    let text = match String::from_utf8(buffer) {
        Ok(text) => text,
        Err(error) => {
            let valid = error.utf8_error().valid_up_to();
            if limit - valid > 3 {
                return None;
            }
            let mut bytes = error.into_bytes();
            bytes.truncate(valid);
            String::from_utf8(bytes).ok()?
        }
    };
    Some(format!(
        "{text}\n… (truncated: showing the first {limit} of {total_bytes} bytes)"
    ))
}

#[tauri::command]
fn original_trajectory_available(
    store: State<'_, LibraryStore>,
    source: String,
    trajectory_id: String,
) -> Result<bool, AppError> {
    validate_source(&source)?;
    Ok(
        original_trajectory_path(store.inner(), &source, &trajectory_id)?
            .is_some_and(|path| is_probably_text_file(&path)),
    )
}

fn is_probably_text_file(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut sample = [0_u8; 4096];
    match file.read(&mut sample) {
        Ok(read) => !sample[..read].contains(&0),
        Err(_) => false,
    }
}

fn original_trajectory_path(
    store: &LibraryStore,
    source: &str,
    trajectory_id: &str,
) -> Result<Option<PathBuf>, AppError> {
    let connection = store.connection()?;
    let path = connection
        .query_row(
            "
            SELECT path FROM trajectories
            WHERE source = ?1 AND id = ?2 AND sync_error IS NOT NULL
            ",
            params![source, trajectory_id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten()
        .map(PathBuf::from);
    Ok(path)
}

#[tauri::command]
async fn sync_source(
    app: AppHandle,
    store: State<'_, LibraryStore>,
    source: String,
    limit: Option<u16>,
) -> Result<SourceLibrary, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || sync_source_blocking(app, store, source, limit))
        .await
        .map_err(|error| AppError::Message(format!("Trajectory sync task failed: {error}")))?
}

fn sync_source_blocking(
    app: AppHandle,
    store: LibraryStore,
    source: String,
    limit: Option<u16>,
) -> Result<SourceLibrary, AppError> {
    validate_source(&source)?;
    if matches!(limit, Some(0)) {
        return Err(AppError::Message(
            "Sync limit must be greater than zero".into(),
        ));
    }

    let parent = store
        .path
        .parent()
        .ok_or_else(|| AppError::Message("Library path has no parent".into()))?;
    fs::create_dir_all(parent)?;
    let nonce = format!(
        "{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    let output = parent.join(format!(".worker-{source}-{nonce}.jsonl"));
    let known_path = parent.join(format!(".worker-{source}-{nonce}.known.json"));
    let temporary_files = TemporaryFiles(vec![output.clone(), known_path.clone()]);
    let _sync_lock =
        SourceSyncLock::acquire(&parent.join(format!(".sync-{source}.lock")), WORKER_TIMEOUT)?;
    cleanup_source_worker_files(parent, &source)?;

    let known = known_fingerprints(&store, &source)?;
    fs::write(&known_path, serde_json::to_vec(&known)?)?;

    let worker = worker_path(&app)?;
    let node = node_executable(&app)?;
    let mut command = Command::new(node);
    command
        .arg(worker)
        .arg(&source)
        .arg("--output")
        .arg(&output)
        .arg("--known")
        .arg(&known_path)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    if source == "deepagents"
        && let Some(python) = python_executable()
    {
        command.env("PYTHON", python);
    }
    if let Some(limit) = limit {
        command.arg("--limit").arg(limit.to_string());
    }
    run_worker_with_timeout(command, WORKER_TIMEOUT)?;

    let result = apply_worker_output(&store, &source, &output)?;
    drop(temporary_files);
    Ok(result)
}

struct TemporaryFiles(Vec<PathBuf>);

impl Drop for TemporaryFiles {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

fn cleanup_source_worker_files(parent: &Path, source: &str) -> Result<(), AppError> {
    let prefix = format!(".worker-{source}-");
    for entry in fs::read_dir(parent)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with(&prefix)
            && (name.ends_with(".jsonl") || name.ends_with(".known.json"))
            && entry.file_type()?.is_file()
        {
            match fs::remove_file(entry.path()) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
    }
    Ok(())
}

struct SourceSyncLock(fs::File);

impl SourceSyncLock {
    fn acquire(path: &Path, timeout: Duration) -> Result<Self, AppError> {
        let file = fs::OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(path)?;
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            // `flock` is scoped to this open file description and is released by
            // the OS on drop or process exit, so crashes cannot leave stale locks.
            let started = Instant::now();
            loop {
                let result =
                    unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
                if result == 0 {
                    break;
                }
                let error = std::io::Error::last_os_error();
                if !matches!(
                    error.raw_os_error(),
                    Some(code) if code == libc::EWOULDBLOCK || code == libc::EAGAIN
                ) {
                    return Err(error.into());
                }
                if started.elapsed() >= timeout {
                    return Err(AppError::Message(
                        "Timed out waiting for another app window to finish refreshing this source"
                            .into(),
                    ));
                }
                thread::sleep(Duration::from_millis(100));
            }
        }
        Ok(Self(file))
    }
}

impl Drop for SourceSyncLock {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            // Unlocking the valid descriptor held by this guard cannot violate
            // memory safety; errors are intentionally ignored during cleanup.
            unsafe {
                libc::flock(self.0.as_raw_fd(), libc::LOCK_UN);
            }
        }
    }
}

fn run_worker_with_timeout(mut command: Command, timeout: Duration) -> Result<(), AppError> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn()?;
    let stderr = child.stderr.take();
    let mut stderr_reader = Some(thread::spawn(move || {
        stderr
            .map(|stderr| read_tail(stderr, WORKER_STDERR_LIMIT))
            .unwrap_or_default()
    }));
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            let stderr = stderr_reader
                .take()
                .and_then(|reader| reader.join().ok())
                .unwrap_or_default();
            if status.success() {
                return Ok(());
            }
            let stderr = String::from_utf8_lossy(&stderr).trim().to_owned();
            return Err(AppError::Message(if stderr.is_empty() {
                format!("Trajectory worker exited with {status}")
            } else {
                stderr
            }));
        }
        if started.elapsed() >= timeout {
            #[cfg(unix)]
            {
                // The worker can launch a Python helper. It is safe to signal the
                // negative child PID because `process_group(0)` created a new,
                // worker-owned process group immediately before spawning it.
                unsafe {
                    libc::kill(-(child.id() as i32), libc::SIGKILL);
                }
            }
            #[cfg(not(unix))]
            let _ = child.kill();
            let _ = child.wait();
            if let Some(reader) = stderr_reader.take() {
                let _ = reader.join();
            }
            return Err(AppError::Message(format!(
                "Trajectory worker exceeded its {} minute timeout",
                timeout.as_secs() / 60
            )));
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn read_tail(mut reader: impl Read, limit: usize) -> Vec<u8> {
    if limit == 0 {
        return Vec::new();
    }
    let mut output = Vec::with_capacity(limit);
    let mut chunk = [0_u8; 8192];
    while let Ok(read) = reader.read(&mut chunk) {
        if read == 0 {
            break;
        }
        if read >= limit {
            output.clear();
            output.extend_from_slice(&chunk[read - limit..read]);
            continue;
        }
        let overflow = output.len().saturating_add(read).saturating_sub(limit);
        if overflow > 0 {
            output.drain(..overflow);
        }
        output.extend_from_slice(&chunk[..read]);
    }
    output
}

fn known_fingerprints(
    store: &LibraryStore,
    source: &str,
) -> Result<BTreeMap<String, String>, AppError> {
    let connection = store.connection()?;
    let mut statement = connection.prepare(
        "
        SELECT id, fingerprint FROM trajectories
        WHERE source = ?1 AND fingerprint IS NOT NULL AND sync_error IS NULL
        ",
    )?;
    Ok(statement
        .query_map([source], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<BTreeMap<_, _>, _>>()?)
}

fn apply_worker_output(
    store: &LibraryStore,
    source: &str,
    output: &Path,
) -> Result<SourceLibrary, AppError> {
    let file = fs::File::open(output)?;
    let mut connection = store.connection()?;
    let transaction = connection.transaction()?;
    transaction.execute_batch(
        "
        CREATE TEMP TABLE IF NOT EXISTS current_sync_ids (
          id TEXT PRIMARY KEY
        ) WITHOUT ROWID;
        DELETE FROM current_sync_ids;
        ",
    )?;
    let mut footer: Option<(Option<String>, bool, Option<String>)> = None;
    for line in BufReader::new(file).lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        if footer.is_some() {
            return Err(AppError::Message(
                "Worker returned data after its completion event".into(),
            ));
        }
        let event: Value = serde_json::from_str(&line)?;
        match event.get("kind").and_then(Value::as_str) {
            Some("unchanged") => {
                let id = required_string(&event, "id")?;
                let ordinal = required_i64(&event, "ordinal")?;
                validate_ordinal(ordinal)?;
                let changed = transaction.execute(
                    "UPDATE trajectories SET ordinal = ?3 WHERE source = ?1 AND id = ?2",
                    params![source, id, ordinal],
                )?;
                if changed != 1 {
                    return Err(AppError::Message(format!(
                        "Worker marked missing trajectory {id:?} as unchanged"
                    )));
                }
                transaction.execute(
                    "INSERT OR IGNORE INTO current_sync_ids(id) VALUES (?1)",
                    [id],
                )?;
            }
            Some("trajectory") => {
                let trajectory = event
                    .get("trajectory")
                    .ok_or_else(|| AppError::Message("Worker trajectory event was empty".into()))?;
                let id = required_string(trajectory, "id")?;
                let ordinal = required_i64(&event, "ordinal")?;
                validate_ordinal(ordinal)?;
                let fingerprint = event.get("fingerprint").and_then(Value::as_str);
                let search_text = required_string(&event, "searchText")?;
                upsert_trajectory(
                    &transaction,
                    source,
                    trajectory,
                    ordinal,
                    fingerprint,
                    search_text,
                )?;
                transaction.execute(
                    "INSERT OR IGNORE INTO current_sync_ids(id) VALUES (?1)",
                    [id],
                )?;
            }
            Some("complete") => {
                let event_source = required_string(&event, "source")?;
                if event_source != source {
                    return Err(AppError::Message(format!(
                        "Worker returned source {event_source:?} for {source:?}"
                    )));
                }
                footer = Some((
                    event
                        .get("syncedAt")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                    event
                        .get("complete")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                    event
                        .get("error")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                ));
            }
            other => {
                return Err(AppError::Message(format!(
                    "Worker returned unknown event kind {other:?}"
                )));
            }
        }
    }
    let (synced_at, complete, error) =
        footer.ok_or_else(|| AppError::Message("Worker output had no completion event".into()))?;

    if let Some(error) = error {
        transaction.rollback()?;
        let connection = store.connection()?;
        let previous_complete = connection
            .query_row(
                "SELECT complete FROM sources WHERE source = ?1",
                [source],
                |row| row.get::<_, bool>(0),
            )
            .optional()?
            .unwrap_or(false);
        connection.execute(
            "
            INSERT INTO sources(source, synced_at, complete, error)
            VALUES (?1, NULL, ?2, ?3)
            ON CONFLICT(source) DO UPDATE SET
              complete = sources.complete,
              error = excluded.error
            ",
            params![source, previous_complete, error],
        )?;
        return load_source_library(&connection, source);
    }

    if complete {
        transaction.execute(
            "
            DELETE FROM trajectory_search
            WHERE rowid IN (
              SELECT rowid FROM trajectories
              WHERE source = ?1
                AND id NOT IN (SELECT id FROM current_sync_ids)
            )
            ",
            [source],
        )?;
        transaction.execute(
            "
            DELETE FROM trajectories
            WHERE source = ?1
              AND id NOT IN (SELECT id FROM current_sync_ids)
            ",
            [source],
        )?;
    }
    upsert_source(&transaction, source, synced_at.as_deref(), complete, None)?;
    transaction.commit()?;
    let connection = store.connection()?;
    load_source_library(&connection, source)
}

fn upsert_source(
    transaction: &Transaction<'_>,
    source: &str,
    synced_at: Option<&str>,
    complete: bool,
    error: Option<&str>,
) -> Result<(), AppError> {
    transaction.execute(
        "
        INSERT INTO sources(source, synced_at, complete, error)
        VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(source) DO UPDATE SET
          synced_at = excluded.synced_at,
          complete = excluded.complete,
          error = excluded.error
        ",
        params![source, synced_at, complete, error],
    )?;
    Ok(())
}

fn upsert_trajectory(
    transaction: &Transaction<'_>,
    source: &str,
    trajectory: &Value,
    ordinal: i64,
    fingerprint: Option<&str>,
    search_text: &str,
) -> Result<(), AppError> {
    let summary = trajectory_summary(trajectory)?;
    if summary.source != source {
        return Err(AppError::Message(format!(
            "Trajectory {:?} returned source {:?} for {:?}",
            summary.id, summary.source, source
        )));
    }
    validate_trajectory_value(trajectory)?;
    let json = serde_json::to_string(trajectory)?;
    let summary_search_text = [
        Some(summary.id.as_str()),
        summary.path.as_deref(),
        summary.updated_at.as_deref(),
        summary.title.as_deref(),
        summary.sync_error.as_deref(),
        summary.model.as_deref(),
        summary.cwd.as_deref(),
        summary.git_branch.as_deref(),
        summary.agent_type.as_deref(),
        summary.agent_description.as_deref(),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join("\n")
    .to_lowercase();
    // Summary fields and the transcript body form one corpus so the short-query
    // fallback and the trigram index agree on what a search can match.
    let stored_search_text = if search_text.is_empty() {
        summary_search_text
    } else {
        format!("{summary_search_text}\n{}", search_text.to_lowercase())
    };
    transaction.execute(
        "
        INSERT INTO trajectories(
          source, id, ordinal, path, updated_at, title, size_bytes, sync_error,
          model, cwd, git_branch, parent_id, agent_type, agent_description,
          spawn_depth, tool_use_id, fingerprint, trajectory_json, search_text
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                ?15, ?16, ?17, ?18, ?19)
        ON CONFLICT(source, id) DO UPDATE SET
          ordinal = excluded.ordinal,
          path = excluded.path,
          updated_at = excluded.updated_at,
          title = excluded.title,
          size_bytes = excluded.size_bytes,
          sync_error = excluded.sync_error,
          model = excluded.model,
          cwd = excluded.cwd,
          git_branch = excluded.git_branch,
          parent_id = excluded.parent_id,
          agent_type = excluded.agent_type,
          agent_description = excluded.agent_description,
          spawn_depth = excluded.spawn_depth,
          tool_use_id = excluded.tool_use_id,
          fingerprint = excluded.fingerprint,
          trajectory_json = excluded.trajectory_json,
          search_text = excluded.search_text
        ",
        params![
            source,
            summary.id,
            ordinal,
            summary.path,
            summary.updated_at,
            summary.title,
            summary
                .size_bytes
                .and_then(|value| i64::try_from(value).ok()),
            summary.sync_error,
            summary.model,
            summary.cwd,
            summary.git_branch,
            summary.parent_id,
            summary.agent_type,
            summary.agent_description,
            summary.spawn_depth,
            summary.tool_use_id,
            fingerprint,
            json,
            stored_search_text
        ],
    )?;
    let row_id = transaction.query_row(
        "SELECT rowid FROM trajectories WHERE source = ?1 AND id = ?2",
        params![source, summary.id],
        |row| row.get::<_, i64>(0),
    )?;
    transaction.execute("DELETE FROM trajectory_search WHERE rowid = ?1", [row_id])?;
    transaction.execute(
        "INSERT INTO trajectory_search(rowid, body) VALUES (?1, ?2)",
        params![row_id, stored_search_text],
    )?;
    Ok(())
}

fn trajectory_summary(trajectory: &Value) -> Result<TrajectorySummary, AppError> {
    let id = required_string(trajectory, "id")?.to_owned();
    let source = required_string(trajectory, "source")?.to_owned();
    let meta = trajectory
        .get("records")
        .and_then(Value::as_array)
        .and_then(|records| {
            records
                .iter()
                .find(|record| record.get("role").and_then(Value::as_str) == Some("meta"))
        });
    Ok(TrajectorySummary {
        id,
        source,
        path: optional_string(trajectory, "path"),
        updated_at: optional_string(trajectory, "updatedAt"),
        title: optional_string(trajectory, "title"),
        size_bytes: trajectory.get("sizeBytes").and_then(Value::as_u64),
        sync_error: optional_string(trajectory, "syncError"),
        model: meta.and_then(|value| optional_string(value, "model")),
        cwd: meta.and_then(|value| optional_string(value, "cwd")),
        git_branch: meta.and_then(|value| optional_string(value, "git_branch")),
        parent_id: optional_string(trajectory, "parentId"),
        agent_type: optional_string(trajectory, "agentType"),
        agent_description: optional_string(trajectory, "agentDescription"),
        spawn_depth: trajectory.get("spawnDepth").and_then(Value::as_i64),
        tool_use_id: optional_string(trajectory, "toolUseId"),
    })
}

fn validate_trajectory_value(trajectory: &Value) -> Result<(), AppError> {
    let id = required_string(trajectory, "id")?;
    required_string(trajectory, "source")?;
    let records = trajectory
        .get("records")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::Message(format!("Trajectory {id:?} has no records")))?;
    if records.is_empty() {
        return Err(AppError::Message(format!(
            "Trajectory {id:?} has an empty record array"
        )));
    }
    for (index, record) in records.iter().enumerate() {
        let role = required_string(record, "role")?;
        match role {
            "meta" => {
                required_string(record, "source")?;
            }
            "user" | "assistant" | "reasoning" => {
                required_string(record, "timestamp")?;
                if !matches!(record.get("content"), Some(Value::String(_) | Value::Null)) {
                    return Err(AppError::Message(format!(
                        "Trajectory {id:?} record {index} has invalid content"
                    )));
                }
                if let Some(calls) = record.get("tool_calls") {
                    let calls = calls.as_array().ok_or_else(|| {
                        AppError::Message(format!(
                            "Trajectory {id:?} record {index} has invalid tool calls"
                        ))
                    })?;
                    for call in calls {
                        required_string(call, "id")?;
                        required_string(call, "name")?;
                        required_string(call, "args")?;
                    }
                }
            }
            "tool" => {
                required_string(record, "timestamp")?;
                required_string(record, "tool_call_id")?;
                required_string(record, "content")?;
            }
            _ => {
                return Err(AppError::Message(format!(
                    "Trajectory {id:?} record {index} has unsupported role {role:?}"
                )));
            }
        }
    }
    let diagnostics = trajectory
        .get("diagnostics")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::Message(format!("Trajectory {id:?} has no diagnostics")))?;
    for diagnostic in diagnostics {
        required_string(diagnostic, "code")?;
        required_string(diagnostic, "message")?;
    }
    Ok(())
}

fn required_string<'a>(value: &'a Value, key: &str) -> Result<&'a str, AppError> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Message(format!("Worker value is missing string field {key:?}")))
}

fn required_i64(value: &Value, key: &str) -> Result<i64, AppError> {
    value
        .get(key)
        .and_then(Value::as_i64)
        .ok_or_else(|| AppError::Message(format!("Worker value is missing integer field {key:?}")))
}

fn validate_ordinal(ordinal: i64) -> Result<(), AppError> {
    if ordinal < 0 {
        Err(AppError::Message(
            "Worker trajectory ordinal cannot be negative".into(),
        ))
    } else {
        Ok(())
    }
}

fn optional_string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn listing_fingerprint(trajectory: &Value) -> Option<String> {
    let updated = trajectory.get("updatedAt").and_then(Value::as_str);
    let size = trajectory.get("sizeBytes").and_then(Value::as_u64);
    if updated.is_none() && size.is_none() {
        return None;
    }
    serde_json::to_string(&(
        NORMALIZER_CACHE_VERSION,
        trajectory.get("path").and_then(Value::as_str),
        updated,
        size,
    ))
    .ok()
}

fn value_search_text(value: &Value) -> String {
    fn collect(value: &Value, output: &mut String) {
        match value {
            Value::String(text) => {
                output.push_str(text);
                output.push('\n');
            }
            Value::Array(items) => {
                for item in items {
                    collect(item, output);
                }
            }
            Value::Object(fields) => {
                for item in fields.values() {
                    collect(item, output);
                }
            }
            _ => {}
        }
    }
    let mut output = String::new();
    collect(value, &mut output);
    output.to_lowercase()
}

fn validate_source(source: &str) -> Result<(), AppError> {
    if SOURCE_IDS.contains(&source) {
        Ok(())
    } else {
        Err(AppError::Message(format!(
            "Unsupported trajectory source: {source}"
        )))
    }
}

fn worker_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    #[cfg(debug_assertions)]
    {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/trajectory-worker.mjs");
        if path.exists() {
            return Ok(path);
        }
    }

    let path = app
        .path()
        .resource_dir()
        .map_err(|error| AppError::Message(error.to_string()))?
        .join("resources/trajectory-worker.mjs");
    if path.exists() {
        Ok(path)
    } else {
        Err(AppError::Message(format!(
            "Trajectory worker is missing at {}",
            path.display()
        )))
    }
}

fn node_executable(app: &AppHandle) -> Result<PathBuf, AppError> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let bundled = resource_dir.join("resources/node/bin/node");
        if compatible_node(&bundled) {
            return Ok(bundled);
        }
    }
    executable_candidates("node")
        .into_iter()
        .find(|candidate| compatible_node(candidate))
        .or_else(|| login_shell_executable("node").filter(|candidate| compatible_node(candidate)))
        .ok_or_else(|| {
            AppError::Message("Node.js 22.5 or newer is required to sync local trajectories".into())
        })
}

fn python_executable() -> Option<PathBuf> {
    executable_candidates("python3")
        .into_iter()
        .find(|candidate| executable_works(candidate, "--version"))
        .or_else(|| {
            login_shell_executable("python3")
                .filter(|candidate| executable_works(candidate, "--version"))
        })
}

fn executable_candidates(name: &str) -> Vec<PathBuf> {
    let mut candidates = vec![PathBuf::from(name)];
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(format!(".nvm/current/bin/{name}")));
        candidates.push(home.join(format!(".volta/bin/{name}")));
        candidates.push(home.join(format!(".local/share/fnm/aliases/default/bin/{name}")));
        candidates.push(home.join(format!(".local/share/mise/shims/{name}")));
        candidates.push(home.join(format!(".asdf/shims/{name}")));
        if name == "node" {
            let versions = home.join(".nvm/versions/node");
            if let Ok(entries) = fs::read_dir(versions) {
                let mut nvm_nodes = entries
                    .flatten()
                    .map(|entry| entry.path().join("bin/node"))
                    .collect::<Vec<_>>();
                nvm_nodes.sort_by(|left, right| right.cmp(left));
                candidates.extend(nvm_nodes);
            }
        }
    }
    candidates.push(PathBuf::from(format!("/opt/homebrew/bin/{name}")));
    candidates.push(PathBuf::from(format!("/usr/local/bin/{name}")));
    candidates.push(PathBuf::from(format!("/usr/bin/{name}")));
    candidates
}

fn login_shell_executable(name: &str) -> Option<PathBuf> {
    if !matches!(name, "node" | "python3") {
        return None;
    }
    Command::new("/bin/zsh")
        .args(["-lic", &format!("command -v {name}")])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|value| PathBuf::from(value.trim()))
        .filter(|path| path.is_file())
}

fn compatible_node(candidate: &Path) -> bool {
    Command::new(candidate)
        .arg("--version")
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .is_some_and(|version| node_version_supported(&version))
}

fn executable_works(candidate: &Path, argument: &str) -> bool {
    Command::new(candidate)
        .arg(argument)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

fn node_version_supported(version: &str) -> bool {
    let mut parts = version
        .trim()
        .trim_start_matches('v')
        .split('.')
        .filter_map(|part| part.parse::<u32>().ok());
    let major = parts.next().unwrap_or_default();
    let minor = parts.next().unwrap_or_default();
    major > 22 || (major == 22 && minor >= 5)
}

fn create_main_window(app: &AppHandle) -> Result<(), AppError> {
    let mut config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or_else(|| AppError::Message("The main window is not configured".into()))?;
    loop {
        let id = NEXT_WINDOW_ID.fetch_add(1, Ordering::Relaxed);
        let label = format!("main-{id}");
        if app.get_webview_window(&label).is_none() {
            config.label = label;
            break;
        }
    }
    WebviewWindowBuilder::from_config(app, &config)?.build()?;
    Ok(())
}

#[tauri::command]
async fn open_main_window(app: AppHandle) -> Result<(), AppError> {
    create_main_window(&app)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .menu(|app| {
            let menu = Menu::default(app)?;
            let new_window = MenuItemBuilder::with_id(NEW_WINDOW_MENU_ID, "New Window")
                .accelerator("CmdOrCtrl+N")
                .build(app)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let mut added_to_file_menu = false;
            for item in menu.items()? {
                if let MenuItemKind::Submenu(submenu) = item
                    && submenu.text()? == "File"
                {
                    submenu.prepend(&separator)?;
                    submenu.prepend(&new_window)?;
                    added_to_file_menu = true;
                    break;
                }
            }
            if !added_to_file_menu {
                let file = Submenu::with_items(app, "File", true, &[&new_window])?;
                menu.insert(&file, 0)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == NEW_WINDOW_MENU_ID
                && let Err(error) = create_main_window(app)
            {
                eprintln!("{error}");
            }
        })
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            let store = LibraryStore::open(
                directory.join("library.sqlite"),
                directory.join("library.json"),
            )
            .map_err(|error| -> Box<dyn std::error::Error> { Box::new(error) })?;
            app.manage(store);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_library,
            load_trajectory,
            load_original_trajectory,
            original_trajectory_available,
            search_trajectories,
            sync_source,
            open_main_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running Trajectories");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temporary_directory(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "trajectories-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    fn sample_trajectory(id: &str, content: &str) -> Value {
        serde_json::json!({
            "id": id,
            "source": "codex",
            "path": format!("/tmp/{id}.jsonl"),
            "updatedAt": "2026-07-27T00:00:00.000Z",
            "sizeBytes": 42,
            "records": [
                {"role": "meta", "source": "codex", "cwd": "/workspace", "model": "gpt-5"},
                {"role": "user", "content": content, "timestamp": "2026-07-27T00:00:00.000Z"}
            ],
            "diagnostics": []
        })
    }

    #[test]
    fn source_validation_matches_public_catalog() {
        for source in SOURCE_IDS {
            assert!(validate_source(source).is_ok());
        }
        assert!(validate_source("unknown").is_err());
    }

    #[test]
    fn requires_node_with_builtin_sqlite() {
        assert!(!node_version_supported("v20.19.0"));
        assert!(!node_version_supported("v22.4.1"));
        assert!(node_version_supported("v22.5.0"));
        assert!(node_version_supported("v24.1.0"));
        assert!(!node_version_supported("not-a-version"));
    }

    #[test]
    fn terminates_workers_that_exceed_the_timeout() {
        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", "sleep 1"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let error = run_worker_with_timeout(command, Duration::from_millis(20)).unwrap_err();
        assert!(error.to_string().contains("timeout"));
    }

    #[test]
    fn prevents_cross_process_style_duplicate_source_refreshes() {
        let root = temporary_directory("source-lock");
        fs::create_dir_all(&root).unwrap();
        let path = root.join(".sync-codex.lock");
        let first = SourceSyncLock::acquire(&path, Duration::from_secs(1)).unwrap();
        assert!(SourceSyncLock::acquire(&path, Duration::from_millis(10)).is_err());
        drop(first);
        assert!(SourceSyncLock::acquire(&path, Duration::from_secs(1)).is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sqlite_cache_loads_summaries_and_trajectories_on_demand() {
        let root = temporary_directory("sqlite");
        fs::create_dir_all(&root).unwrap();
        let store =
            LibraryStore::open(root.join("library.sqlite"), root.join("library.json")).unwrap();
        let trajectory = sample_trajectory("session-1", "needle in a transcript");
        let mut connection = store.connection().unwrap();
        let transaction = connection.transaction().unwrap();
        upsert_trajectory(
            &transaction,
            "codex",
            &trajectory,
            0,
            Some("fingerprint"),
            "session-1 needle in a transcript",
        )
        .unwrap();
        upsert_source(
            &transaction,
            "codex",
            Some("2026-07-27T00:00:00.000Z"),
            true,
            None,
        )
        .unwrap();
        transaction.commit().unwrap();

        let state = load_library_state(&store).unwrap();
        let source = state.sources.get("codex").unwrap();
        assert_eq!(source.trajectories.len(), 1);
        assert_eq!(source.trajectories[0].model.as_deref(), Some("gpt-5"));
        assert_eq!(
            search_trajectory_ids(&store, "codex", "needle").unwrap(),
            vec!["session-1"]
        );
        assert_eq!(
            search_trajectory_ids(&store, "codex", "IN").unwrap(),
            vec!["session-1"]
        );
        // Short queries must match the search corpus only, never JSON syntax
        // such as the "role" keys present in every stored trajectory.
        assert!(
            search_trajectory_ids(&store, "codex", "ro")
                .unwrap()
                .is_empty()
        );
        assert!(
            search_trajectory_ids(&store, "codex", "%")
                .unwrap()
                .is_empty()
        );
        let connection = store.connection().unwrap();
        let loaded: String = connection
            .query_row(
                "SELECT trajectory_json FROM trajectories WHERE source='codex' AND id='session-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&loaded).unwrap(), trajectory);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stores_and_returns_session_hierarchy_fields() {
        let root = temporary_directory("hierarchy");
        fs::create_dir_all(&root).unwrap();
        let store =
            LibraryStore::open(root.join("library.sqlite"), root.join("library.json")).unwrap();
        let mut agent = sample_trajectory("agent-1", "subagent transcript");
        agent["source"] = Value::String("claude-code".into());
        agent["records"][0]["source"] = Value::String("claude-code".into());
        agent["parentId"] = Value::String("parent-session".into());
        agent["agentType"] = Value::String("Explore".into());
        agent["agentDescription"] = Value::String("Survey repository layout".into());
        agent["spawnDepth"] = Value::from(1);
        agent["toolUseId"] = Value::String("toolu_1".into());
        let mut connection = store.connection().unwrap();
        let transaction = connection.transaction().unwrap();
        upsert_trajectory(&transaction, "claude-code", &agent, 0, None, "agent-1").unwrap();
        upsert_source(
            &transaction,
            "claude-code",
            Some("2026-07-27T00:00:00.000Z"),
            true,
            None,
        )
        .unwrap();
        transaction.commit().unwrap();

        let state = load_library_state(&store).unwrap();
        let summary = &state.sources.get("claude-code").unwrap().trajectories[0];
        assert_eq!(summary.parent_id.as_deref(), Some("parent-session"));
        assert_eq!(summary.agent_type.as_deref(), Some("Explore"));
        assert_eq!(
            summary.agent_description.as_deref(),
            Some("Survey repository layout")
        );
        assert_eq!(summary.spawn_depth, Some(1));
        assert_eq!(summary.tool_use_id.as_deref(), Some("toolu_1"));
        // The spawn metadata joins the search corpus so "explore" finds agents.
        assert_eq!(
            search_trajectory_ids(&store, "claude-code", "survey repository").unwrap(),
            vec!["agent-1"]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn migrates_a_version_2_cache_in_place() {
        let root = temporary_directory("schema-migration");
        fs::create_dir_all(&root).unwrap();
        let path = root.join("library.sqlite");
        let connection = open_connection(&path).unwrap();
        // A faithful version-2 schema: no hierarchy columns.
        connection
            .execute_batch(
                "
                CREATE TABLE sources (
                  source TEXT PRIMARY KEY,
                  synced_at TEXT,
                  complete INTEGER NOT NULL DEFAULT 0,
                  error TEXT
                );
                CREATE TABLE trajectories (
                  source TEXT NOT NULL,
                  id TEXT NOT NULL,
                  ordinal INTEGER NOT NULL,
                  path TEXT,
                  updated_at TEXT,
                  title TEXT,
                  size_bytes INTEGER,
                  sync_error TEXT,
                  model TEXT,
                  cwd TEXT,
                  git_branch TEXT,
                  fingerprint TEXT,
                  trajectory_json TEXT NOT NULL,
                  search_text TEXT NOT NULL,
                  PRIMARY KEY (source, id)
                );
                CREATE VIRTUAL TABLE trajectory_search USING fts5(
                  body,
                  tokenize='trigram',
                  content='',
                  contentless_delete=1
                );
                INSERT INTO trajectories(
                  source, id, ordinal, trajectory_json, search_text
                ) VALUES ('codex', 'kept', 0, '{}', 'kept');
                PRAGMA user_version = 2;
                ",
            )
            .unwrap();
        drop(connection);

        let store = LibraryStore::open(path.clone(), root.join("library.json")).unwrap();
        assert!(store.warning.is_none());
        assert_eq!(store.trajectory_count().unwrap(), 1);
        let connection = store.connection().unwrap();
        let version: u32 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 4);
        let row: (Option<String>, Option<String>) = connection
            .query_row(
                "SELECT parent_id, tool_use_id FROM trajectories WHERE id = 'kept'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(row, (None, None));
        drop(connection);

        // Reopening an already-migrated cache must not re-run the ALTERs.
        let reopened = LibraryStore::open(path, root.join("library.json")).unwrap();
        assert!(reopened.warning.is_none());
        assert_eq!(reopened.trajectory_count().unwrap(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn migrates_legacy_json_and_removes_it_after_success() {
        let root = temporary_directory("migration");
        fs::create_dir_all(&root).unwrap();
        let legacy_path = root.join("library.json");
        fs::write(
            &legacy_path,
            serde_json::to_vec(&serde_json::json!({
                "version": 1,
                "firstLaunch": false,
                "sources": {
                    "codex": {
                        "source": "codex",
                        "trajectories": [sample_trajectory("legacy", "migrated")],
                        "syncedAt": "2026-07-27T00:00:00.000Z",
                        "complete": true,
                        "error": null
                    }
                }
            }))
            .unwrap(),
        )
        .unwrap();
        let store = LibraryStore::open(root.join("library.sqlite"), legacy_path.clone()).unwrap();
        assert!(!legacy_path.exists());
        assert_eq!(store.trajectory_count().unwrap(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn preserves_an_unsupported_legacy_cache_for_recovery() {
        let root = temporary_directory("legacy-version");
        fs::create_dir_all(&root).unwrap();
        let legacy_path = root.join("library.json");
        fs::write(
            &legacy_path,
            r#"{"version":2,"firstLaunch":false,"sources":{}}"#,
        )
        .unwrap();
        let store = LibraryStore::open(root.join("library.sqlite"), legacy_path.clone()).unwrap();
        assert!(store.warning.is_some());
        assert!(!legacy_path.exists());
        assert!(
            fs::read_dir(&root)
                .unwrap()
                .flatten()
                .any(|entry| entry.file_name().to_string_lossy().contains("corrupt-"))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn recovers_an_unreadable_sqlite_cache() {
        let root = temporary_directory("corrupt");
        fs::create_dir_all(&root).unwrap();
        let database_path = root.join("library.sqlite");
        fs::write(&database_path, "not a sqlite database").unwrap();
        let store = LibraryStore::open(database_path.clone(), root.join("library.json")).unwrap();
        assert!(store.warning.is_some());
        assert_eq!(store.trajectory_count().unwrap(), 0);
        assert!(
            fs::read_dir(&root)
                .unwrap()
                .flatten()
                .any(|entry| entry.file_name().to_string_lossy().contains("corrupt-"))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn does_not_treat_transient_database_errors_as_corruption() {
        let busy = AppError::Sqlite(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_BUSY),
            Some("database is locked".into()),
        ));
        assert!(!recoverable_database_error(&busy));
        assert!(!recoverable_legacy_error(&busy));
        assert!(recoverable_legacy_error(&AppError::Message(
            "invalid cached trajectory".into()
        )));
    }

    #[test]
    fn bounds_worker_stderr_to_its_tail() {
        let input = (0_u8..=255).cycle().take(100_000).collect::<Vec<_>>();
        let tail = read_tail(input.as_slice(), 1024);
        assert_eq!(tail.len(), 1024);
        assert_eq!(tail, input[input.len() - 1024..]);
    }

    #[test]
    fn removes_only_abandoned_worker_files_for_the_selected_source() {
        let root = temporary_directory("worker-cleanup");
        fs::create_dir_all(&root).unwrap();
        let stale_output = root.join(".worker-codex-old.jsonl");
        let stale_known = root.join(".worker-codex-old.known.json");
        let other_source = root.join(".worker-pi-active.jsonl");
        let unrelated = root.join("notes.jsonl");
        for path in [&stale_output, &stale_known, &other_source, &unrelated] {
            fs::write(path, "test").unwrap();
        }
        cleanup_source_worker_files(&root, "codex").unwrap();
        assert!(!stale_output.exists());
        assert!(!stale_known.exists());
        assert!(other_source.exists());
        assert!(unrelated.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_refresh_preserves_previous_completeness() {
        let root = temporary_directory("error");
        fs::create_dir_all(&root).unwrap();
        let store =
            LibraryStore::open(root.join("library.sqlite"), root.join("library.json")).unwrap();
        let connection = store.connection().unwrap();
        connection
            .execute(
                "INSERT INTO sources(source, complete) VALUES ('codex', 0)",
                [],
            )
            .unwrap();
        let output = root.join("output.jsonl");
        fs::write(
            &output,
            "{\"kind\":\"complete\",\"source\":\"codex\",\"syncedAt\":\"now\",\"complete\":false,\"error\":\"offline\"}\n",
        )
        .unwrap();
        let result = apply_worker_output(&store, "codex", &output).unwrap();
        assert!(!result.complete);
        assert_eq!(result.error.as_deref(), Some("offline"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn applies_streamed_refreshes_and_reuses_unchanged_rows() {
        let root = temporary_directory("stream");
        fs::create_dir_all(&root).unwrap();
        let store =
            LibraryStore::open(root.join("library.sqlite"), root.join("library.json")).unwrap();
        let output = root.join("output.jsonl");
        let trajectory = sample_trajectory("streamed", "searchable streamed content");
        let events = [
            serde_json::json!({
                "kind": "trajectory",
                "ordinal": 0,
                "fingerprint": "[2,\"/tmp/streamed.jsonl\",\"2026-07-27T00:00:00.000Z\",42]",
                "searchText": "searchable streamed content",
                "trajectory": trajectory
            }),
            serde_json::json!({
                "kind": "complete",
                "source": "codex",
                "syncedAt": "2026-07-27T00:00:00.000Z",
                "complete": true
            }),
        ];
        fs::write(
            &output,
            format!(
                "{}\n{}\n",
                serde_json::to_string(&events[0]).unwrap(),
                serde_json::to_string(&events[1]).unwrap()
            ),
        )
        .unwrap();
        let first = apply_worker_output(&store, "codex", &output).unwrap();
        assert_eq!(first.trajectories.len(), 1);
        assert_eq!(
            search_trajectory_ids(&store, "codex", "streamed content").unwrap(),
            vec!["streamed"]
        );

        fs::write(
            &output,
            concat!(
                "{\"kind\":\"unchanged\",\"id\":\"streamed\",\"ordinal\":0}\n",
                "{\"kind\":\"complete\",\"source\":\"codex\",\"syncedAt\":\"later\",\"complete\":true}\n"
            ),
        )
        .unwrap();
        let second = apply_worker_output(&store, "codex", &output).unwrap();
        assert_eq!(second.trajectories.len(), 1);
        assert_eq!(second.synced_at.as_deref(), Some("later"));

        fs::write(
            &output,
            "{\"kind\":\"complete\",\"source\":\"codex\",\"syncedAt\":\"empty\",\"complete\":true}\n",
        )
        .unwrap();
        let empty = apply_worker_output(&store, "codex", &output).unwrap();
        assert!(empty.trajectories.is_empty());
        assert!(
            search_trajectory_ids(&store, "codex", "streamed content")
                .unwrap()
                .is_empty()
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_worker_events_after_completion() {
        let root = temporary_directory("stream-footer");
        fs::create_dir_all(&root).unwrap();
        let store =
            LibraryStore::open(root.join("library.sqlite"), root.join("library.json")).unwrap();
        let output = root.join("output.jsonl");
        fs::write(
            &output,
            concat!(
                "{\"kind\":\"complete\",\"source\":\"codex\",\"syncedAt\":\"now\",\"complete\":true}\n",
                "{\"kind\":\"unchanged\",\"id\":\"late\",\"ordinal\":0}\n"
            ),
        )
        .unwrap();
        assert!(
            apply_worker_output(&store, "codex", &output)
                .unwrap_err()
                .to_string()
                .contains("after its completion")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn truncates_oversized_original_transcripts_at_utf8_boundaries() {
        let root = temporary_directory("original-excerpt");
        fs::create_dir_all(&root).unwrap();
        let path = root.join("original.jsonl");
        fs::write(&path, "abcdéfgh").unwrap();
        assert_eq!(
            read_original_excerpt(&path, 64).as_deref(),
            Some("abcdéfgh")
        );
        // A five-byte limit lands inside the two-byte "é" and must back up to
        // the previous character boundary instead of returning invalid UTF-8.
        let excerpt = read_original_excerpt(&path, 5).unwrap();
        assert!(excerpt.starts_with("abcd\n… (truncated"));
        assert!(excerpt.contains("of 9 bytes"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn original_trajectory_is_limited_to_failed_cached_entries() {
        let root = temporary_directory("original");
        fs::create_dir_all(&root).unwrap();
        let original_path = root.join("original.jsonl");
        fs::write(&original_path, "{\"type\":\"message\"}\n").unwrap();
        let mut failed = sample_trajectory("failed", "failed");
        failed["path"] = Value::String(original_path.to_string_lossy().into_owned());
        failed["syncError"] = Value::String("bad line".into());
        let healthy = sample_trajectory("healthy", "healthy");
        let store =
            LibraryStore::open(root.join("library.sqlite"), root.join("library.json")).unwrap();
        let mut connection = store.connection().unwrap();
        let transaction = connection.transaction().unwrap();
        upsert_trajectory(&transaction, "codex", &failed, 0, None, "failed").unwrap();
        upsert_trajectory(&transaction, "codex", &healthy, 1, None, "healthy").unwrap();
        transaction.commit().unwrap();
        let failed_path = original_trajectory_path(&store, "codex", "failed").unwrap();
        let healthy_path = original_trajectory_path(&store, "codex", "healthy").unwrap();
        assert!(failed_path.as_deref().is_some_and(is_probably_text_file));
        assert_eq!(
            failed_path.and_then(|path| fs::read_to_string(path).ok()),
            Some("{\"type\":\"message\"}\n".into())
        );
        assert!(healthy_path.is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
