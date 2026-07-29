import type { LibraryState, StoredTrajectory } from "../types";

const longListing = Array.from(
  { length: 48 },
  (_, index) => `src/components/widget-${String(index + 1).padStart(2, "0")}.tsx`,
).join("\n");

const codexTrajectory: StoredTrajectory = {
  id: "rollout-2026-07-27-trajectory-reader",
  source: "codex",
  path: "/Users/example/.codex/sessions/2026/07/27/rollout-demo.jsonl",
  title: "Build a local trajectory reader",
  updatedAt: "2026-07-27T17:42:00.000Z",
  sizeBytes: 48_312,
  model: "gpt-5.3-codex",
  cwd: "/Users/example/Code/trajectories",
  diagnostics: [
    {
      code: "timestamps_interpolated",
      message: "Interpolated timestamps for two transport records.",
      count: 2,
    },
  ],
  records: [
    {
      role: "meta",
      source: "codex",
      cwd: "/Users/example/Code/trajectories",
      git_branch: "feature/reader",
      model: "gpt-5.3-codex",
    },
    {
      role: "user",
      content:
        "Build a three-pane reader for trajectories across every supported coding harness.",
      timestamp: "2026-07-27T17:32:00.000Z",
    },
    {
      role: "reasoning",
      content:
        "I'll inspect the existing applications, identify the reusable transcript boundary, and then implement synchronization before the interface.",
      timestamp: "2026-07-27T17:32:03.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call-1",
          name: "exec_command",
          args: '{"cmd":"rg --files src src-tauri"}',
        },
        {
          id: "call-2",
          name: "read_file",
          args: '{"path":"src/App.tsx"}',
        },
        {
          id: "call-3",
          name: "read_file",
          args: '{"path":"src-tauri/src/lib.rs"}',
        },
        {
          id: "call-4",
          name: "list_files",
          args: '{"path":"src/components"}',
        },
      ],
      timestamp: "2026-07-27T17:32:08.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-1",
      content:
        "src/App.tsx\nsrc/styles.css\nsrc-tauri/src/lib.rs\nsrc-tauri/tauri.conf.json",
      timestamp: "2026-07-27T17:32:09.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-2",
      content:
        "import { useState } from \"react\";\n\nexport default function App() {\n  const [library, setLibrary] = useState(null);\n  return <main>…</main>;\n}",
      timestamp: "2026-07-27T17:32:10.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-3",
      content: "fn main() {\n    trajectories_lib::run();\n}",
      timestamp: "2026-07-27T17:32:11.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-4",
      content: longListing,
      timestamp: "2026-07-27T17:32:14.000Z",
    },
    {
      role: "assistant",
      content:
        "The reader needs a shared transcript model first. I'll extract the renderer into its own package, then wire the three panes around it.",
      timestamp: "2026-07-27T17:33:00.000Z",
    },
    {
      role: "user",
      content: "Great — make tool output collapse by default and add search.",
      timestamp: "2026-07-27T17:35:00.000Z",
    },
    {
      role: "reasoning",
      content:
        "Collapsing needs stable keys per record. The search index should live on disk so launches stay fast.",
      timestamp: "2026-07-27T17:35:02.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call-5",
          name: "edit_file",
          args: JSON.stringify({
            file_path: "src/App.tsx",
            old_string: 'const [library, setLibrary] = useState(null);',
            new_string:
              'const [library, setLibrary] = useState(null);\nconst [query, setQuery] = useState("");',
          }),
        },
        {
          id: "call-6",
          name: "exec_command",
          args: '{"cmd":"npm test"}',
        },
      ],
      timestamp: "2026-07-27T17:36:00.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-5",
      content: "ok",
      timestamp: "2026-07-27T17:36:02.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-6",
      content:
        "> trajectories@0.1.0 test\n> node --test\n\n✔ pairs tool calls and results (12ms)\n✔ renders collapsed activity (9ms)\n\n2 passing",
      timestamp: "2026-07-27T17:36:40.000Z",
    },
    {
      role: "assistant",
      content:
        "Done. Tool calls now collapse into activity rows and the session search runs against an on-disk index.\n\n- Every Trajectory source appears in the sidebar.\n- Tool calls remain compact until expanded.\n- Search results highlight in the transcript.",
      timestamp: "2026-07-27T17:37:00.000Z",
    },
    {
      role: "user",
      content: "Can you fetch the upstream README and align our wording?",
      timestamp: "2026-07-27T17:40:00.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call-7",
          name: "web_fetch",
          args: '{"url":"https://github.com/letta-ai/trajectory"}',
        },
        {
          id: "call-8",
          name: "grep",
          args: '{"pattern":"normalize","path":"README.md"}',
        },
      ],
      timestamp: "2026-07-27T17:40:30.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-7",
      content:
        "# Trajectory\n\nA normalized trace format for coding agents…",
      timestamp: "2026-07-27T17:40:34.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-8",
      content: "README.md:12: normalizes them into Trajectory v1 traces",
      timestamp: "2026-07-27T17:40:36.000Z",
    },
    {
      role: "assistant",
      content:
        "Aligned — the README now matches upstream's vocabulary and links to the Trajectory spec.",
      timestamp: "2026-07-27T17:42:00.000Z",
    },
  ],
};

function simpleTrajectory(
  source: StoredTrajectory["source"],
  id: string,
  title: string,
  updatedAt: string,
  options: {
    model?: string;
    cwd?: string;
    syncError?: string;
  } = {},
): StoredTrajectory {
  const cwd = options.cwd ?? "/Users/example/Code/project";
  return {
    id,
    source,
    path: `/Users/example/.${source}/${id}`,
    title,
    updatedAt,
    diagnostics: [],
    ...(options.model ? { model: options.model } : {}),
    ...(options.syncError ? { syncError: options.syncError } : {}),
    cwd,
    records: [
      { role: "meta", source, cwd, ...(options.model ? { model: options.model } : {}) },
      {
        role: "user",
        content: title,
        timestamp: updatedAt,
      },
      {
        role: "assistant",
        content: "Completed the requested task.",
        timestamp: updatedAt,
      },
    ],
  };
}

function emptyTrajectory(
  source: StoredTrajectory["source"],
  id: string,
  updatedAt: string,
): StoredTrajectory {
  return {
    id,
    source,
    path: `/Users/example/.${source}/${id}`,
    updatedAt,
    diagnostics: [],
    syncError:
      "Transcript did not contain any normalizable assistant records.",
    records: [{ role: "meta", source }],
  };
}

/**
 * A Claude Code session that fanned work out to two subagents, plus the two
 * agent transcripts linked back to it — the demo for hierarchy navigation.
 */
const claudeParentTrajectory: StoredTrajectory = {
  id: "session-fan-out",
  source: "claude-code",
  path: "/Users/example/.claude/projects/-Users-example-Code-trajectories/session-fan-out.jsonl",
  title: "Audit the sync pipeline with subagents",
  updatedAt: "2026-07-27T16:30:00.000Z",
  model: "claude-opus-4-8",
  cwd: "/Users/example/Code/trajectories",
  diagnostics: [],
  records: [
    {
      role: "meta",
      source: "claude-code",
      cwd: "/Users/example/Code/trajectories",
      model: "claude-opus-4-8",
    },
    {
      role: "user",
      content:
        "Audit the sync pipeline. Fan the read-only research out to agents.",
      timestamp: "2026-07-27T16:00:00.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "toolu_demo_worker",
          name: "Task",
          args: JSON.stringify({
            subagent_type: "Explore",
            description: "Audit the worker normalization",
            prompt: "Read scripts/trajectory-worker.mjs and report risks.",
          }),
        },
        {
          id: "toolu_demo_cache",
          name: "Task",
          args: JSON.stringify({
            subagent_type: "Explore",
            description: "Audit the SQLite cache",
            prompt: "Read src-tauri/src/lib.rs and report risks.",
          }),
        },
      ],
      timestamp: "2026-07-27T16:00:10.000Z",
    },
    {
      role: "tool",
      tool_call_id: "toolu_demo_worker",
      content: "Worker audit: fingerprints skip unchanged transcripts; fine.",
      timestamp: "2026-07-27T16:10:00.000Z",
    },
    {
      role: "tool",
      tool_call_id: "toolu_demo_cache",
      content: "Cache audit: refreshes commit atomically per source; fine.",
      timestamp: "2026-07-27T16:12:00.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "toolu_demo_workflow",
          name: "Workflow",
          args: JSON.stringify({
            name: "review-changes",
            args: "review the sync pipeline changes",
          }),
        },
      ],
      timestamp: "2026-07-27T16:15:00.000Z",
    },
    {
      role: "tool",
      tool_call_id: "toolu_demo_workflow",
      content:
        "Workflow launched in background. Task ID: demo1\nTranscript dir: /Users/example/.claude/projects/-Users-example-Code-trajectories/session-fan-out/subagents/workflows/wf_demo01",
      timestamp: "2026-07-27T16:15:05.000Z",
    },
    {
      role: "assistant",
      content:
        "Both agents came back clean and the review workflow confirmed it. The pipeline holds up: unchanged transcripts are skipped by fingerprint and refreshes commit atomically.",
      timestamp: "2026-07-27T16:30:00.000Z",
    },
  ],
};

function demoAgentTrajectory(
  id: string,
  toolUseId: string,
  description: string,
  updatedAt: string,
  workflowRunId?: string,
): StoredTrajectory {
  const store =
    "/Users/example/.claude/projects/-Users-example-Code-trajectories/session-fan-out/subagents";
  return {
    id,
    source: "claude-code",
    path: workflowRunId
      ? `${store}/workflows/${workflowRunId}/agent-${id}.jsonl`
      : `${store}/agent-${id}.jsonl`,
    title: description,
    updatedAt,
    model: "claude-opus-4-8",
    cwd: "/Users/example/Code/trajectories",
    agent: workflowRunId
      ? {
          parentId: "session-fan-out",
          agentType: "workflow-subagent",
          workflowRunId,
        }
      : {
          parentId: "session-fan-out",
          agentType: "Explore",
          description,
          toolUseId,
        },
    diagnostics: [],
    records: [
      {
        role: "meta",
        source: "claude-code",
        cwd: "/Users/example/Code/trajectories",
        model: "claude-opus-4-8",
      },
      {
        role: "user",
        content: `${description}: read the code and report risks.`,
        timestamp: "2026-07-27T16:00:12.000Z",
      },
      {
        role: "assistant",
        content: "Reviewed the code path; no correctness risks found.",
        timestamp: updatedAt,
      },
    ],
  };
}

export const demoLibrary: LibraryState = {
  version: 2,
  firstLaunch: false,
  sources: {
    codex: {
      source: "codex",
      syncedAt: "2026-07-27T17:45:00.000Z",
      complete: true,
      trajectories: [
        codexTrajectory,
        simpleTrajectory(
          "codex",
          "rollout-search-index",
          "Add fuzzy search to the session index",
          "2026-07-26T20:20:00.000Z",
          { model: "gpt-5.3-codex", cwd: "/Users/example/Code/trajectories" },
        ),
        emptyTrajectory("codex", "rollout-empty-1", "2026-07-26T09:00:00.000Z"),
        simpleTrajectory(
          "codex",
          "rollout-rendering-tests",
          "Test Markdown and tool rendering",
          "2026-07-25T12:14:00.000Z",
          { model: "gpt-5.5", cwd: "/Users/example/Code/qmux" },
        ),
        emptyTrajectory("codex", "rollout-empty-2", "2026-07-24T22:10:00.000Z"),
      ],
    },
    "claude-code": {
      source: "claude-code",
      syncedAt: "2026-07-27T17:45:00.000Z",
      complete: true,
      trajectories: [
        claudeParentTrajectory,
        demoAgentTrajectory(
          "worker-audit",
          "toolu_demo_worker",
          "Audit the worker normalization",
          "2026-07-27T16:10:00.000Z",
        ),
        demoAgentTrajectory(
          "cache-audit",
          "toolu_demo_cache",
          "Audit the SQLite cache",
          "2026-07-27T16:12:00.000Z",
        ),
        demoAgentTrajectory(
          "review-bugs",
          "",
          "Review the diff for correctness bugs",
          "2026-07-27T16:20:00.000Z",
          "wf_demo01",
        ),
        demoAgentTrajectory(
          "review-verify",
          "",
          "Adversarially verify the findings",
          "2026-07-27T16:24:00.000Z",
          "wf_demo01",
        ),
        simpleTrajectory(
          "claude-code",
          "agent-a81d",
          "Refactor the transcript adapter",
          "2026-07-27T15:06:00.000Z",
          {
            model: "claude-opus-4-8",
            cwd: "/Users/example/Code/trajectories",
          },
        ),
        simpleTrajectory(
          "claude-code",
          "agent-ff20",
          "Investigate the flaky integration test",
          "2026-07-24T08:41:00.000Z",
          { model: "claude-sonnet-4-5", cwd: "/Users/example/Code/qmux" },
        ),
      ],
    },
    "letta-code": {
      source: "letta-code",
      syncedAt: "2026-07-27T17:45:00.000Z",
      complete: true,
      trajectories: [
        simpleTrajectory(
          "letta-code",
          "agent-1/conversation-4",
          "Consolidate memories from recent work",
          "2026-07-23T18:10:00.000Z",
          { model: "moonshotai/kimi-k2.6", cwd: "/Users/example/Code/tb" },
        ),
      ],
    },
    deepagents: {
      source: "deepagents",
      complete: true,
      trajectories: [],
      error: "Python checkpoint dependencies are not available.",
    },
    hermes: { source: "hermes", complete: true, trajectories: [] },
    openclaw: { source: "openclaw", complete: true, trajectories: [] },
    openhands: { source: "openhands", complete: true, trajectories: [] },
    pi: { source: "pi", complete: true, trajectories: [] },
  },
};
