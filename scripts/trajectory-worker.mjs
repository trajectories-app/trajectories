import {
  listTrajectories,
  normalizeCheckpoint,
  normalizeTranscript,
} from "@letta-ai/trajectory";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import {
  createWriteStream,
  mkdirSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { once } from "node:events";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SUPPORTED_SOURCES = [
  "claude-code",
  "codex",
  "deepagents",
  "hermes",
  "letta-code",
  "openclaw",
  "openhands",
  "pi",
];

const FILE_SOURCES = new Set([
  "claude-code",
  "codex",
  "letta-code",
  "openclaw",
  "pi",
]);
// Bump this alongside Rust's migration fingerprint whenever normalization
// behavior changes and unchanged native transcripts need to be reprocessed.
const NORMALIZER_CACHE_VERSION = 7;
const DEEP_AGENTS_DEPENDENCY_PROBE = [
  "from langchain_core.messages import AIMessage, HumanMessage, ToolMessage",
  "from langgraph.checkpoint.sqlite import SqliteSaver",
  "from langgraph.graph.message import add_messages",
  "from langgraph.types import Overwrite",
].join("; ");

export function deepAgentsDependenciesAvailable(
  python = process.env.PYTHON ?? "python3",
) {
  const result = spawnSync(python, ["-c", DEEP_AGENTS_DEPENDENCY_PROBE], {
    stdio: "ignore",
    windowsHide: true,
  });
  return result.error === undefined && result.status === 0;
}

/**
 * Discover every trajectory for a source, respecting Trajectory's opaque
 * cursor contract. A finite limit is used only for the first-launch preview.
 */
export async function discoverSource(source, limit) {
  const items = [];
  let cursor;
  do {
    const remaining = limit === undefined ? 250 : limit - items.length;
    if (remaining <= 0) break;
    const page = await listTrajectories({
      source,
      limit: Math.min(250, remaining),
      ...(cursor ? { cursor } : {}),
    });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

/**
 * Claude Code stores subagent transcripts beside their parent session at
 * `<project>/<parentSessionId>/subagents/agent-<id>.jsonl`, with a
 * `agent-<id>.meta.json` sidecar describing how the agent was launched.
 * Everything here is best-effort: a missing or malformed sidecar still yields
 * the parent link, and non-subagent paths yield nothing.
 */
export function subagentLink(source, listing) {
  if (source !== "claude-code" || !listing.path) return undefined;
  const segments = listing.path.split(/[\\/]/);
  const filename = segments.at(-1) ?? "";
  const subagentsIndex = segments.lastIndexOf("subagents");
  if (
    subagentsIndex < 1 ||
    !filename.startsWith("agent-") ||
    !filename.endsWith(".jsonl")
  ) {
    return undefined;
  }
  const link = { parentId: segments[subagentsIndex - 1] };
  // Workflow runs nest their agents one directory deeper:
  // `subagents/workflows/<runId>/agent-*.jsonl`.
  if (
    segments[subagentsIndex + 1] === "workflows" &&
    segments.length > subagentsIndex + 3
  ) {
    link.workflowRunId = segments[subagentsIndex + 2];
  }
  try {
    const meta = JSON.parse(
      readFileSync(listing.path.replace(/\.jsonl$/, ".meta.json"), "utf8"),
    );
    for (const key of ["agentType", "description", "toolUseId"]) {
      if (typeof meta?.[key] === "string" && meta[key]) link[key] = meta[key];
    }
    // Agents spawned by other agents (spawnDepth ≥ 2) name their true
    // spawner; their toolUseId points into that agent's transcript, not the
    // session's. Prefer it over the path-derived session id.
    if (typeof meta?.parentAgentId === "string" && meta.parentAgentId) {
      link.parentId = meta.parentAgentId;
    }
  } catch {
    // The sidecar is optional; the path alone still identifies the parent.
  }
  return link;
}

export async function normalizeListing(source, listing) {
  let result;
  if (source === "deepagents") {
    result = await normalizeCheckpoint({
      source,
      checkpoint: { threadId: listing.id, path: listing.path },
    });
  } else {
    const transcript = loadTranscript(source, listing);
    result = normalizeTranscript({ source, transcript });
  }

  const agent = subagentLink(source, listing);
  return {
    ...listing,
    source,
    // An agent's launch description names the task better than its first
    // user message, which usually opens with injected context.
    title:
      listing.title ||
      agent?.description ||
      deriveTitle(result.records, listing.id),
    ...(agent ? { agent } : {}),
    records: result.records,
    diagnostics: result.diagnostics,
  };
}

export async function syncSource(source, limit) {
  const trajectories = [];
  const footer = await streamSource(source, limit, new Map(), async (event) => {
    if (event.kind === "trajectory") trajectories.push(event.trajectory);
  });
  return {
    source,
    trajectories,
    syncedAt: footer.syncedAt,
    complete: footer.complete,
    ...(footer.error ? { error: footer.error } : {}),
  };
}

export async function streamSource(
  source,
  limit,
  known,
  emit,
  dependencies = /** @type {{
    deepAgentsDependenciesAvailable?: () => boolean | Promise<boolean>;
    discover?: typeof discoverSource;
    normalize?: typeof normalizeListing;
  }} */ ({}),
) {
  if (!SUPPORTED_SOURCES.includes(source)) {
    throw new Error(`Unsupported trajectory source: ${source}`);
  }

  const syncedAt = new Date().toISOString();
  if (source === "deepagents") {
    const dependenciesAvailable =
      dependencies.deepAgentsDependenciesAvailable ??
      deepAgentsDependenciesAvailable;
    if (!(await dependenciesAvailable())) {
      // Nothing was listed, so the refresh must stay incomplete: a complete
      // footer with no listings would delete previously cached sessions.
      const footer = {
        kind: "complete",
        source,
        syncedAt,
        complete: false,
      };
      await emit(footer);
      return footer;
    }
  }

  let listings;
  try {
    listings = await (dependencies.discover ?? discoverSource)(source, limit);
  } catch (error) {
    const footer = {
      kind: "complete",
      source,
      syncedAt,
      complete: false,
      error: errorMessage(error),
    };
    await emit(footer);
    return footer;
  }

  for (let ordinal = 0; ordinal < listings.length; ordinal += 1) {
    const listing = listings[ordinal];
    const fingerprint = listingFingerprint(listing);
    if (fingerprint && known.get(listing.id) === fingerprint) {
      await emit({ kind: "unchanged", id: listing.id, ordinal, fingerprint });
      continue;
    }

    let trajectory;
    try {
      trajectory = await (dependencies.normalize ?? normalizeListing)(
        source,
        listing,
      );
    } catch (error) {
      const agent = subagentLink(source, listing);
      trajectory = {
        ...listing,
        source,
        title: listing.title || agent?.description || listing.id,
        ...(agent ? { agent } : {}),
        records: [{ role: "meta", source }],
        diagnostics: [],
        syncError: errorMessage(error),
      };
    }
    await emit({
      kind: "trajectory",
      ordinal,
      fingerprint,
      searchText: trajectorySearchText(trajectory),
      trajectory,
    });
  }

  const footer = {
    kind: "complete",
    source,
    syncedAt,
    complete: limit === undefined,
  };
  await emit(footer);
  return footer;
}

function listingFingerprint(listing) {
  if (listing.updatedAt === undefined && listing.sizeBytes === undefined) {
    return undefined;
  }
  return JSON.stringify([
    NORMALIZER_CACHE_VERSION,
    listing.path,
    listing.updatedAt ?? null,
    listing.sizeBytes ?? null,
  ]);
}

function trajectorySearchText(trajectory) {
  const values = [
    trajectory.id,
    trajectory.title,
    trajectory.path,
    trajectory.agent?.agentType,
    trajectory.agent?.description,
    trajectory.agent?.workflowRunId,
    ...trajectory.records.flatMap((record) => {
      if (record.role === "meta") {
        return [record.cwd, record.git_branch, record.model];
      }
      if (record.role === "tool") {
        return [record.content, record.tool_call_id];
      }
      return [
        record.content,
        ...(record.tool_calls?.flatMap((call) => [
          call.name,
          call.args,
        ]) ?? []),
      ];
    }),
  ];
  return values.filter(Boolean).join("\n").toLowerCase();
}

function loadTranscript(source, listing) {
  if (FILE_SOURCES.has(source)) {
    return readFileSync(listing.path, "utf8");
  }
  if (source === "hermes") {
    return exportHermesSession(listing.path, listing.id);
  }
  if (source === "openhands") {
    return JSON.stringify(assembleOpenHandsEvents(listing.path));
  }
  throw new Error(`No transcript loader registered for ${source}`);
}

/**
 * Trajectory intentionally leaves Hermes row export to its caller. Keep this
 * read-only and include the session envelope so cwd/model/title metadata can
 * reach the normalized meta record and renderer.
 */
export function exportHermesSession(path, sessionId) {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const session =
      database.prepare("SELECT * FROM sessions WHERE id = ?").get(sessionId) ??
      undefined;
    const messages = database
      .prepare("SELECT * FROM messages WHERE session_id = ? ORDER BY id")
      .all(sessionId);
    return JSON.stringify({ session, messages });
  } finally {
    database.close();
  }
}

/**
 * OpenHands stores differ across releases: event JSON may be one object, an
 * array/envelope, or line-delimited. Recursively collect the session directory,
 * flatten every recognized shape, de-duplicate by event id, then restore
 * chronological order for the adapter.
 */
export function assembleOpenHandsEvents(directory) {
  const events = [];
  for (const path of collectEventFiles(directory)) {
    const raw = readFileSync(path, "utf8").trim();
    if (!raw) continue;
    try {
      appendOpenHandsValue(events, JSON.parse(raw));
      continue;
    } catch {
      // Fall through to JSONL; malformed lines are ignored individually.
    }
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        appendOpenHandsValue(events, JSON.parse(line));
      } catch {
        // Trajectory ignores unrecognized transport noise as well.
      }
    }
  }

  const seen = new Set();
  return events
    .filter((event) => {
      if (!event || typeof event !== "object") return false;
      // Older OpenHands stores number event ids while newer ones use strings.
      const id =
        typeof event.id === "string"
          ? event.id
          : typeof event.id === "number"
            ? String(event.id)
            : undefined;
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .sort(compareOpenHandsEvents);
}

function collectEventFiles(root) {
  const paths = [];
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return paths;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      paths.push(...collectEventFiles(path));
    } else if (
      entry.isFile() &&
      [".json", ".jsonl"].includes(extname(entry.name).toLowerCase())
    ) {
      paths.push(path);
    }
  }
  return paths;
}

function appendOpenHandsValue(events, value) {
  if (Array.isArray(value)) {
    events.push(...value);
  } else if (value && typeof value === "object" && Array.isArray(value.items)) {
    events.push(...value.items);
  } else if (value && typeof value === "object") {
    events.push(value);
  }
}

function compareOpenHandsEvents(left, right) {
  const leftTime = Date.parse(typeof left.timestamp === "string" ? left.timestamp : "");
  const rightTime = Date.parse(
    typeof right.timestamp === "string" ? right.timestamp : "",
  );
  const safeLeft = Number.isNaN(leftTime) ? 0 : leftTime;
  const safeRight = Number.isNaN(rightTime) ? 0 : rightTime;
  if (safeLeft !== safeRight) return safeLeft - safeRight;
  return String(left.id).localeCompare(String(right.id));
}

export function deriveTitle(records, fallback) {
  const content = records
    .filter(
      (record) =>
        record.role === "user" && typeof record.content === "string",
    )
    .map((record) => userTitleContent(record.content))
    .find(Boolean);
  if (!content) return fallback;
  const firstLine = content.split(/\r?\n/, 1)[0];
  return firstLine.length > 96 ? `${firstLine.slice(0, 95)}…` : firstLine;
}

const TITLE_IMAGE_MARKER =
  /\[Image: source: [^\]\n]*\]|\[Image: \/[^\]\n]*\]|\[Image #\d+\]|\[Image\]|<image\b(?=[^>\r\n]*\bname=(?:"\[Image(?: #\d+)?\]"|'\[Image(?: #\d+)?\]'|\[Image(?: #\d+)?\]))(?=[^>\r\n]*\bpath=(?:"[^"\r\n]+"|'[^'\r\n]+'))[^>\r\n]*>[\t\r\n ]*<\/image>/g;

function userTitleContent(content) {
  let index = skipWhitespace(content, 0);
  let strippedContext = false;
  const firstLineEnd = content.indexOf("\n", index);
  const firstLine = content
    .slice(index, firstLineEnd === -1 ? content.length : firstLineEnd)
    .replace(/\r$/, "");
  if (/^# AGENTS\.md instructions for(?:\s|$)/.test(firstLine)) {
    index = firstLineEnd === -1 ? content.length : firstLineEnd + 1;
    strippedContext = true;
  }

  while (index < content.length) {
    index = skipWhitespace(content, index);
    const block = parseTaggedInstructionBlockAt(content, index);
    if (!block) break;
    index = block.end;
    strippedContext = true;
  }

  const candidate = (strippedContext ? content.slice(index) : content)
    .replace(TITLE_IMAGE_MARKER, " ")
    .trim();
  return candidate || null;
}

function parseTaggedInstructionBlockAt(content, start) {
  const openingTag = parseOpeningTagAt(content, start);
  if (!openingTag) return null;
  const opening = `<${openingTag.tag}>`;
  const closing = `</${openingTag.tag}>`;
  let depth = 1;
  let index = openingTag.end;
  while (index < content.length) {
    const nextOpening = content.indexOf(opening, index);
    const nextClosing = content.indexOf(closing, index);
    if (nextClosing === -1) return null;
    if (nextOpening !== -1 && nextOpening < nextClosing) {
      depth += 1;
      index = nextOpening + opening.length;
      continue;
    }
    depth -= 1;
    index = nextClosing + closing.length;
    if (depth === 0) return { end: index };
  }
  return null;
}

function parseOpeningTagAt(value, start) {
  if (value[start] !== "<") return null;
  const openingEnd = value.indexOf(">", start + 1);
  if (openingEnd === -1) return null;
  const tag = value.slice(start + 1, openingEnd);
  return /^[A-Za-z0-9_-]+$/.test(tag)
    ? { tag, end: openingEnd + 1 }
    : null;
}

function skipWhitespace(value, index) {
  while (index < value.length && value[index].trim() === "") index += 1;
  return index;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function parseArguments(argv) {
  const [source, ...args] = argv;
  let output;
  let known;
  let limit;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--output") {
      output = args[++index];
    } else if (args[index] === "--known") {
      known = args[++index];
    } else if (args[index] === "--limit") {
      limit = Number(args[++index]);
    }
  }
  if (!source || !SUPPORTED_SOURCES.includes(source)) {
    throw new Error(`Expected one of: ${SUPPORTED_SOURCES.join(", ")}`);
  }
  if (!output) throw new Error("Missing --output path");
  if (
    limit !== undefined &&
    (!Number.isInteger(limit) || limit < 1 || limit > 1000)
  ) {
    throw new Error("--limit must be an integer from 1 to 1000");
  }
  return {
    source,
    output: resolve(output),
    known: known ? resolve(known) : undefined,
    limit,
  };
}

async function main() {
  const { source, output, known: knownPath, limit } = parseArguments(
    process.argv.slice(2),
  );
  let known = new Map();
  if (knownPath) {
    const value = JSON.parse(readFileSync(knownPath, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Known trajectory fingerprints must be an object");
    }
    known = new Map(Object.entries(value));
  }
  mkdirSync(dirname(output), { recursive: true });
  const destination = createWriteStream(output, { encoding: "utf8" });
  try {
    await streamSource(source, limit, known, async (event) => {
      if (!destination.write(`${JSON.stringify(event)}\n`)) {
        await once(destination, "drain");
      }
    });
    destination.end();
    await once(destination, "finish");
  } catch (error) {
    destination.destroy();
    throw error;
  }
}

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((error) => {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  });
}
