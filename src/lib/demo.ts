import type { LibraryState, StoredTrajectory } from "../types";

const codexTrajectory: StoredTrajectory = {
  id: "rollout-2026-07-27-trajectory-reader",
  source: "codex",
  path: "/Users/example/.codex/sessions/2026/07/27/rollout-demo.jsonl",
  title: "Build a local trajectory reader",
  updatedAt: "2026-07-27T17:42:00.000Z",
  sizeBytes: 48_312,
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
        "I’ll inspect the existing applications, identify the reusable transcript boundary, and then implement synchronization before the interface.",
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
      role: "assistant",
      content:
        "The app now uses a local-first cache and a reusable renderer.\n\n- Every Trajectory source appears in the sidebar.\n- Tool calls remain compact until expanded.\n- Normalization metadata and diagnostics stay visible without overwhelming the conversation.",
      timestamp: "2026-07-27T17:42:00.000Z",
    },
  ],
};

function simpleTrajectory(
  source: StoredTrajectory["source"],
  id: string,
  title: string,
  updatedAt: string,
): StoredTrajectory {
  return {
    id,
    source,
    path: `/Users/example/.${source}/${id}`,
    title,
    updatedAt,
    diagnostics: [],
    records: [
      { role: "meta", source, cwd: "/Users/example/Code/project" },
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
        ),
        simpleTrajectory(
          "codex",
          "rollout-rendering-tests",
          "Test Markdown and tool rendering",
          "2026-07-25T12:14:00.000Z",
        ),
      ],
    },
    "claude-code": {
      source: "claude-code",
      syncedAt: "2026-07-27T17:45:00.000Z",
      complete: true,
      trajectories: [
        simpleTrajectory(
          "claude-code",
          "agent-a81d",
          "Refactor the transcript adapter",
          "2026-07-27T15:06:00.000Z",
        ),
        simpleTrajectory(
          "claude-code",
          "agent-ff20",
          "Investigate the flaky integration test",
          "2026-07-24T08:41:00.000Z",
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
