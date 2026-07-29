import type { ToolTimelineItem } from "./types";

export type ToolActionKind =
  | "read"
  | "write"
  | "edit"
  | "run"
  | "search"
  | "fetch"
  | "list"
  | "agent"
  | "other";

export interface ToolActionDiff {
  removed: string[];
  added: string[];
}

export interface ToolAction {
  kind: ToolActionKind;
  /** Verb-first summary, e.g. "Read README.md" or "Ran npm test". */
  label: string;
  /** Full value behind a shortened label (full path, command, URL). */
  detail?: string;
  /** Human-unit result summary, e.g. "62 lines" or "no result". */
  resultMeta: string;
  /** Old/new line sets for edit-style calls that carry both strings. */
  diff?: ToolActionDiff;
}

const KIND_BY_NAME: Array<[ToolActionKind, RegExp]> = [
  ["read", /^(read|readfile|read_file|file_read|cat|open|open_file|view|view_file|notebookread|notebook_read)$/],
  ["write", /^(write|writefile|write_file|file_write|create|create_file|save|save_file)$/],
  ["edit", /^(edit|edit_file|multiedit|multi_edit|str_replace|str_replace_editor|apply_patch|apply_diff|patch|notebookedit|notebook_edit)$/],
  ["run", /^(bash|sh|shell|zsh|exec|exec_command|execute|run|run_command|run_terminal_cmd|command|terminal|process)$/],
  ["search", /^(grep|rg|ripgrep|search|code_search|find_text|web_search|websearch|search_web)$/],
  ["list", /^(ls|list|list_dir|list_directory|list_files|glob|find|tree)$/],
  ["fetch", /^(web_fetch|webfetch|fetch|fetch_url|http_get|curl|browse|open_url|visit)$/],
  ["agent", /^(task|agent|subagent|dispatch_agent|spawn_agent|sendmessage|send_message|message_agent|workflow|run_workflow)$/],
];

const AGENT_MESSAGE_NAME = /^(sendmessage|send_message|message_agent)$/;
const WORKFLOW_NAME = /^(workflow|run_workflow)$/;

/** The `name` field of a workflow script's `export const meta = {...}`. */
function workflowScriptName(script: string | undefined): string | undefined {
  return script?.match(/\bname\s*:\s*(['"])([^'"\n]+)\1/)?.[2];
}

function argsRecord(item: ToolTimelineItem): Record<string, unknown> | undefined {
  return item.args && typeof item.args === "object" && !Array.isArray(item.args)
    ? (item.args as Record<string, unknown>)
    : undefined;
}

function stringArg(
  args: Record<string, unknown> | undefined,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = args?.[key];
    if (typeof value === "string" && value.trim()) return value;
    if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
      const joined = value.join(" ").trim();
      if (joined) return joined;
    }
  }
  return undefined;
}

/** The tail of a tool name like `mcp__github__get_me` or `repo.read_file`. */
function coreToolName(name: string): string {
  const tail = name.split(/__|[./:]/).filter(Boolean).at(-1) ?? name;
  return tail.toLowerCase();
}

export function toolActionKind(item: ToolTimelineItem): ToolActionKind {
  const name = coreToolName(item.name);
  for (const [kind, pattern] of KIND_BY_NAME) {
    if (pattern.test(name)) return kind;
  }
  return "other";
}

export function humanizeToolName(name: string): string {
  const core = coreToolName(name).replace(/[-_]+/g, " ").trim();
  if (!core) return name;
  return core.charAt(0).toUpperCase() + core.slice(1);
}

/** "src/App.tsx" for "/Users/me/Code/app/src/App.tsx". */
export function pathTail(path: string, segments = 2): string {
  const parts = path.split("/").filter(Boolean);
  if (parts.length <= segments) return parts.join("/") || path;
  return parts.slice(-segments).join("/");
}

function firstLine(value: string): string {
  return value.split("\n", 1)[0] ?? value;
}

function truncate(value: string, length: number): string {
  const trimmed = value.trim();
  return trimmed.length > length ? `${trimmed.slice(0, length - 1)}…` : trimmed;
}

function urlHost(value: string): string {
  try {
    return new URL(value).host || value;
  } catch {
    return truncate(value, 48);
  }
}

function splitDiffLines(value: string): string[] {
  const lines = value.split("\n");
  return lines.length > 200 ? lines.slice(0, 200) : lines;
}

export function formatShortDuration(
  milliseconds: number | undefined,
): string | undefined {
  if (milliseconds === undefined || milliseconds < 1000) return undefined;
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function resultMeta(item: ToolTimelineItem): string {
  if (item.result === undefined) return "no result";
  const trimmed = item.result.trim();
  if (!trimmed) return "no output";
  const lines = trimmed.split("\n");
  if (lines.length === 1 && trimmed.length <= 28) return trimmed;
  return `${lines.length.toLocaleString()} line${lines.length === 1 ? "" : "s"}`;
}

export function toolAction(item: ToolTimelineItem): ToolAction {
  if (item.orphaned) {
    return {
      kind: "other",
      label: "Result without a matching call",
      detail: item.id,
      resultMeta: resultMeta(item),
    };
  }
  const kind = toolActionKind(item);
  const args = argsRecord(item);
  const file = stringArg(args, [
    "file_path",
    "filePath",
    "path",
    "file",
    "filename",
    "notebook_path",
    "target_file",
  ]);
  const meta = resultMeta(item);

  if (kind === "read") {
    return file
      ? { kind, label: `Read ${pathTail(file)}`, detail: file, resultMeta: meta }
      : { kind, label: humanizeToolName(item.name), resultMeta: meta };
  }
  if (kind === "write") {
    return file
      ? { kind, label: `Wrote ${pathTail(file)}`, detail: file, resultMeta: meta }
      : { kind, label: humanizeToolName(item.name), resultMeta: meta };
  }
  if (kind === "edit") {
    const removed = stringArg(args, ["old_string", "oldText", "old_str"]);
    const added = stringArg(args, ["new_string", "newText", "new_str"]);
    const diff =
      removed !== undefined || added !== undefined
        ? {
            removed: removed !== undefined ? splitDiffLines(removed) : [],
            added: added !== undefined ? splitDiffLines(added) : [],
          }
        : undefined;
    const label = file ? `Edited ${pathTail(file)}` : humanizeToolName(item.name);
    const counts =
      diff && (diff.added.length || diff.removed.length)
        ? `+${diff.added.length} −${diff.removed.length}`
        : meta;
    return { kind, label, detail: file, resultMeta: counts, diff };
  }
  if (kind === "run") {
    const command = stringArg(args, ["cmd", "command", "script", "commands"]);
    return command
      ? {
          kind,
          label: `Ran ${truncate(firstLine(command), 64)}`,
          detail: command,
          resultMeta: meta,
        }
      : { kind, label: humanizeToolName(item.name), resultMeta: meta };
  }
  if (kind === "search") {
    const core = coreToolName(item.name);
    const pattern = stringArg(args, ["pattern", "query", "q", "regex", "search"]);
    const web = /web|search_web/.test(core);
    if (pattern) {
      return {
        kind,
        label: web
          ? `Searched the web for “${truncate(pattern, 44)}”`
          : `Searched for “${truncate(pattern, 44)}”`,
        detail: pattern,
        resultMeta: meta,
      };
    }
    return { kind, label: humanizeToolName(item.name), resultMeta: meta };
  }
  if (kind === "list") {
    const target = file ?? stringArg(args, ["dir", "directory", "pattern", "glob"]);
    return target
      ? { kind, label: `Listed ${pathTail(target)}`, detail: target, resultMeta: meta }
      : { kind, label: humanizeToolName(item.name), resultMeta: meta };
  }
  if (kind === "fetch") {
    const url = stringArg(args, ["url", "uri", "link"]);
    return url
      ? { kind, label: `Fetched ${urlHost(url)}`, detail: url, resultMeta: meta }
      : { kind, label: humanizeToolName(item.name), resultMeta: meta };
  }
  if (kind === "agent") {
    // Workflow launches summarize by the workflow's name — passed for saved
    // workflows, declared in the script's meta block for inline ones.
    if (WORKFLOW_NAME.test(coreToolName(item.name))) {
      const workflow =
        stringArg(args, ["name"]) ??
        workflowScriptName(stringArg(args, ["script"]));
      return {
        kind,
        label: workflow
          ? `Ran a workflow — ${truncate(workflow, 48)}`
          : "Ran a workflow",
        detail: workflow,
        resultMeta: meta,
      };
    }
    // Follow-up messages to an already-running agent summarize by what was
    // sent; launches summarize by the task they delegate.
    if (AGENT_MESSAGE_NAME.test(coreToolName(item.name))) {
      const summary = stringArg(args, ["summary", "message", "content"]);
      return {
        kind,
        label: summary
          ? `Messaged an agent — ${truncate(firstLine(summary), 48)}`
          : "Messaged an agent",
        detail: summary,
        resultMeta: meta,
      };
    }
    const description = stringArg(args, ["description", "prompt", "task"]);
    return {
      kind,
      label: description
        ? `Ran an agent — ${truncate(description, 48)}`
        : "Ran an agent",
      detail: description,
      resultMeta: meta,
    };
  }
  const extra = stringArg(args, ["query", "description", "title", "name", "url"]);
  return {
    kind,
    label: extra
      ? `${humanizeToolName(item.name)} — ${truncate(extra, 44)}`
      : humanizeToolName(item.name),
    resultMeta: meta,
  };
}

const CLUSTER_NOUNS: Record<ToolActionKind, [string, string]> = {
  read: ["file", "files"],
  write: ["file", "files"],
  edit: ["file", "files"],
  run: ["command", "commands"],
  search: ["search", "searches"],
  fetch: ["page", "pages"],
  list: ["folder", "folders"],
  agent: ["agent task", "agent tasks"],
  other: ["action", "actions"],
};

const CLUSTER_VERBS: Record<ToolActionKind, string> = {
  read: "Read",
  write: "Wrote",
  edit: "Edited",
  run: "Ran",
  search: "Ran",
  fetch: "Fetched",
  list: "Listed",
  agent: "Ran",
  other: "Took",
};

/** "Read 3 files · ran 2 commands" for a run of consecutive tool calls. */
export function clusterTitle(tools: ToolTimelineItem[]): string {
  const order: ToolActionKind[] = [];
  const subjects = new Map<ToolActionKind, Set<string>>();
  for (const tool of tools) {
    const action = toolAction(tool);
    if (!subjects.has(action.kind)) {
      subjects.set(action.kind, new Set());
      order.push(action.kind);
    }
    subjects.get(action.kind)?.add(action.detail ?? action.label ?? tool.id);
  }
  const parts = order.map((kind, index) => {
    const count = subjects.get(kind)?.size ?? 0;
    const [singular, plural] = CLUSTER_NOUNS[kind];
    const verb = CLUSTER_VERBS[kind];
    const phrase =
      kind === "search" && count === 1
        ? `${verb} a search`
        : `${verb} ${count} ${count === 1 ? singular : plural}`;
    return index === 0
      ? phrase
      : phrase.charAt(0).toLowerCase() + phrase.slice(1);
  });
  return parts.join(", ");
}

/** Wall-clock span across a cluster, when the timestamps allow it. */
export function clusterDurationMs(
  tools: ToolTimelineItem[],
): number | undefined {
  let earliest: number | undefined;
  let latest: number | undefined;
  for (const tool of tools) {
    for (const value of [tool.timestamp, tool.resultTimestamp]) {
      if (!value) continue;
      const parsed = Date.parse(value);
      if (Number.isNaN(parsed)) continue;
      if (earliest === undefined || parsed < earliest) earliest = parsed;
      if (latest === undefined || parsed > latest) latest = parsed;
    }
  }
  return earliest !== undefined && latest !== undefined
    ? latest - earliest
    : undefined;
}
