import { Check, Copy, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { trajectoryMeta, trajectoryStats } from "@trajectories/renderer";
import { cleanModelName } from "./lib/modelNames";
import { projectName } from "./lib/searchQuery";
import type { StoredTrajectory, TrajectorySummary } from "./types";

type InspectorTab = "info" | "notes" | "raw";
type CopyState = "idle" | "copied" | "error";

function formatBytes(bytes: number | undefined) {
  if (bytes === undefined) return undefined;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatDuration(milliseconds: number | undefined) {
  if (milliseconds === undefined) return undefined;
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatStamp(timestamp: string | undefined) {
  if (!timestamp) return undefined;
  const value = new Date(timestamp);
  if (Number.isNaN(value.valueOf())) return timestamp;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

function formatTime(timestamp: string | undefined) {
  if (!timestamp) return undefined;
  const value = new Date(timestamp);
  if (Number.isNaN(value.valueOf())) return timestamp;
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(value);
}

function InfoRow({
  label,
  value,
  detail,
  title,
}: {
  label: string;
  value: string;
  detail?: string;
  title?: string;
}) {
  return (
    <div className="inspector-row">
      <div className="inspector-key">{label}</div>
      <div className="inspector-value" title={title ?? detail}>
        {value}
        {detail ? <small>{detail}</small> : null}
      </div>
    </div>
  );
}

export function Inspector({
  summary,
  trajectory,
  sourceLabel,
  librarySyncedAt,
  canReveal,
  onReveal,
  originalTrajectoryAvailable,
  loadOriginalTrajectory,
  onClose,
}: {
  summary: TrajectorySummary;
  trajectory: StoredTrajectory | null;
  sourceLabel: string;
  librarySyncedAt?: string;
  canReveal: boolean;
  onReveal: () => void;
  originalTrajectoryAvailable: boolean;
  loadOriginalTrajectory?: () => Promise<string | null>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<InspectorTab>("info");
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [pathCopyState, setPathCopyState] = useState<CopyState>("idle");
  const [original, setOriginal] = useState<string | null>(null);
  const [originalError, setOriginalError] = useState<string | null>(null);
  const [originalLoading, setOriginalLoading] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const pathCopyTimer = useRef<number | undefined>(undefined);
  const scope = `${summary.source}:${summary.id}`;

  useEffect(() => {
    setTab("info");
    setOriginal(null);
    setOriginalError(null);
    setOriginalLoading(false);
    setCopyState("idle");
    setPathCopyState("idle");
  }, [scope]);

  useEffect(
    () => () => {
      if (copyTimer.current !== undefined) {
        window.clearTimeout(copyTimer.current);
      }
      if (pathCopyTimer.current !== undefined) {
        window.clearTimeout(pathCopyTimer.current);
      }
    },
    [],
  );

  const meta = trajectory ? trajectoryMeta(trajectory.records) : undefined;
  const stats = trajectory ? trajectoryStats(trajectory.records) : undefined;
  const diagnostics = trajectory?.diagnostics ?? [];
  const rawModel = meta?.model ?? summary.model;
  const model = cleanModelName(rawModel);
  const project = projectName(summary) ?? summary.cwd;
  const branch = meta?.git_branch ?? summary.gitBranch;
  const duration = formatDuration(stats?.durationMs);
  const timing =
    stats?.startedAt || stats?.endedAt
      ? `${formatStamp(stats?.startedAt) ?? "?"} – ${
          formatTime(stats?.endedAt) ?? "?"
        }`
      : undefined;

  // Multi-megabyte sessions would jank the panel; display is truncated,
  // while Copy JSON always carries the complete record.
  const normalizedJson = useMemo(() => {
    if (tab !== "raw" || !trajectory) return undefined;
    const json = JSON.stringify(trajectory.records, null, 2);
    return json.length > 400_000
      ? `${json.slice(0, 400_000)}\n… truncated for display — Copy JSON includes the full record.`
      : json;
  }, [tab, trajectory]);

  const copyJson = async () => {
    if (!trajectory) return;
    let next: CopyState;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable");
      }
      await navigator.clipboard.writeText(
        JSON.stringify(trajectory.records, null, 2),
      );
      next = "copied";
    } catch {
      next = "error";
    }
    setCopyState(next);
    if (copyTimer.current !== undefined) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyState("idle"), 1600);
  };

  const copyPath = async () => {
    if (!summary.path) return;
    let next: CopyState;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable");
      }
      await navigator.clipboard.writeText(summary.path);
      next = "copied";
    } catch {
      next = "error";
    }
    setPathCopyState(next);
    if (pathCopyTimer.current !== undefined) {
      window.clearTimeout(pathCopyTimer.current);
    }
    pathCopyTimer.current = window.setTimeout(
      () => setPathCopyState("idle"),
      1600,
    );
  };

  const showOriginal = () => {
    if (original !== null || originalLoading || !loadOriginalTrajectory) return;
    setOriginalLoading(true);
    setOriginalError(null);
    void loadOriginalTrajectory()
      .then((value) => {
        if (value === null) {
          setOriginalError("The original file is no longer available.");
        } else {
          setOriginal(value);
        }
      })
      .catch(() => setOriginalError("Couldn't read the original file."))
      .finally(() => setOriginalLoading(false));
  };

  return (
    <aside className="inspector" aria-label="Session inspector">
      <div className="inspector-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === "info"}
          className={`inspector-tab${tab === "info" ? " is-active" : ""}`}
          onClick={() => setTab("info")}
        >
          Info
        </button>
        <button
          role="tab"
          aria-selected={tab === "notes"}
          className={`inspector-tab${tab === "notes" ? " is-active" : ""}`}
          onClick={() => setTab("notes")}
        >
          Import notes
          {diagnostics.length ? (
            <span className="inspector-badge">{diagnostics.length}</span>
          ) : null}
        </button>
        <button
          role="tab"
          aria-selected={tab === "raw"}
          className={`inspector-tab${tab === "raw" ? " is-active" : ""}`}
          onClick={() => setTab("raw")}
        >
          Raw
        </button>
        <button
          type="button"
          className="icon-button compact inspector-close"
          aria-label="Close inspector"
          title="Close inspector (⌘I)"
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </div>

      {tab === "info" ? (
        <div className="inspector-body">
          <InfoRow label="Agent" value={sourceLabel} detail={summary.id} />
          {model ? (
            <InfoRow
              label="Model"
              value={model}
              detail={rawModel !== model ? rawModel : undefined}
            />
          ) : null}
          {project ? (
            <InfoRow
              label="Project"
              value={project}
              detail={[summary.cwd, branch ? `branch ${branch}` : undefined]
                .filter(Boolean)
                .join(" · ")}
            />
          ) : null}
          {duration || timing ? (
            <InfoRow
              label="Timing"
              value={duration ?? timing ?? ""}
              detail={duration ? timing : undefined}
            />
          ) : null}
          {summary.path ? (
            <div className="inspector-row">
              <div className="inspector-key">
                {/* Some sources keep many sessions in one store (a shared
                    database or event directory) rather than one file each. */}
                {summary.path.endsWith(".jsonl")
                  ? "Transcript file"
                  : "Session store"}
              </div>
              <div className="inspector-value inspector-path">
                <code>{summary.path}</code>
                <span className="inspector-path-meta">
                  {formatBytes(summary.sizeBytes) ? (
                    <small>{formatBytes(summary.sizeBytes)}</small>
                  ) : null}
                  <button
                    type="button"
                    className={`icon-button compact${
                      pathCopyState === "error" ? " copy-error" : ""
                    }`}
                    aria-label={
                      pathCopyState === "copied"
                        ? "Copied transcript file path"
                        : pathCopyState === "error"
                          ? "Couldn't copy transcript file path"
                          : "Copy transcript file path"
                    }
                    title="Copy transcript file path"
                    onClick={() => void copyPath()}
                  >
                    {pathCopyState === "copied" ? (
                      <Check size={12} />
                    ) : pathCopyState === "error" ? (
                      <X size={12} />
                    ) : (
                      <Copy size={12} />
                    )}
                  </button>
                </span>
              </div>
            </div>
          ) : summary.sizeBytes !== undefined ? (
            <InfoRow
              label="On disk"
              value={formatBytes(summary.sizeBytes) ?? "Original file"}
            />
          ) : null}
          {librarySyncedAt ? (
            <InfoRow
              label="Refreshed"
              value={formatStamp(librarySyncedAt) ?? librarySyncedAt}
              detail={`When ${sourceLabel} sessions were last imported`}
            />
          ) : null}
          <InfoRow
            label="Import"
            value={
              summary.syncError
                ? "Incomplete — part of the file couldn't be read"
                : trajectory
                  ? "Complete"
                  : "Loading…"
            }
            detail={
              !trajectory
                ? undefined
                : diagnostics.length
                  ? `${diagnostics.length} import note${
                      diagnostics.length === 1 ? "" : "s"
                    }`
                  : "No import notes"
            }
            title={summary.syncError}
          />
        </div>
      ) : null}

      {tab === "notes" ? (
        <div className="inspector-body">
          {summary.syncError ? (
            <p className="inspector-note-error">{summary.syncError}</p>
          ) : null}
          {diagnostics.length ? (
            <ul className="inspector-notes">
              {diagnostics.map((diagnostic, index) => (
                <li key={`${diagnostic.code}-${index}`}>
                  <code>{diagnostic.code}</code>
                  <span>{diagnostic.message}</span>
                  <small>
                    {[
                      diagnostic.inputLine !== undefined
                        ? `input line ${diagnostic.inputLine}`
                        : diagnostic.recordIndex !== undefined
                          ? `record ${diagnostic.recordIndex}`
                          : undefined,
                      diagnostic.count !== undefined
                        ? `×${diagnostic.count}`
                        : undefined,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </li>
              ))}
            </ul>
          ) : !summary.syncError ? (
            <p className="inspector-quiet">
              This session imported cleanly — nothing was skipped or guessed.
            </p>
          ) : null}
        </div>
      ) : null}

      {tab === "raw" ? (
        <div className="inspector-body inspector-raw">
          <div className="inspector-key">Normalized · Trajectory v1</div>
          {normalizedJson !== undefined ? (
            <pre>{normalizedJson}</pre>
          ) : (
            <p className="inspector-quiet">Loading session…</p>
          )}
          {originalTrajectoryAvailable && loadOriginalTrajectory ? (
            <>
              <div className="inspector-key">Original file</div>
              {original !== null ? (
                <pre>
                  {original.length > 400_000
                    ? `${original.slice(0, 400_000)}\n… truncated for display.`
                    : original}
                </pre>
              ) : (
                <button
                  type="button"
                  className="header-action inspector-load"
                  disabled={originalLoading}
                  onClick={showOriginal}
                >
                  {originalLoading
                    ? "Loading original…"
                    : originalError ?? "Show original file"}
                </button>
              )}
            </>
          ) : null}
        </div>
      ) : null}

      <div className="inspector-actions">
        {canReveal ? (
          <button type="button" className="header-action" onClick={onReveal}>
            Reveal in Finder
          </button>
        ) : null}
        <button
          type="button"
          className={`header-action${copyState === "error" ? " copy-error" : ""}`}
          disabled={!trajectory}
          onClick={() => void copyJson()}
        >
          {copyState === "copied" ? <Check size={12} /> : <Copy size={12} />}
          {copyState === "copied"
            ? "Copied"
            : copyState === "error"
              ? "Couldn't copy"
              : "Copy JSON"}
        </button>
      </div>
    </aside>
  );
}
