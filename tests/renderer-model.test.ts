import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTrajectoryTimeline,
  parseToolArguments,
  trajectorySearchText,
  trajectoryStats,
} from "../packages/trajectory-renderer/src/model";
import type { RenderableTrajectory } from "../packages/trajectory-renderer/src/types";

const trajectory: RenderableTrajectory = {
  id: "session-1",
  source: "codex",
  path: "/workspace/session.jsonl",
  title: "Build a renderer",
  records: [
    {
      role: "meta",
      source: "codex",
      cwd: "/workspace",
      git_branch: "feature/renderer",
      model: "gpt-5",
    },
    {
      role: "user",
      content: "Build the reusable renderer",
      timestamp: "2026-07-27T00:00:00.000Z",
    },
    {
      role: "reasoning",
      content: "I should inspect the files.",
      timestamp: "2026-07-27T00:00:01.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "call-1", name: "exec_command", args: '{"cmd":"rg --files"}' },
      ],
      timestamp: "2026-07-27T00:00:02.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-1",
      content: "src/App.tsx",
      timestamp: "2026-07-27T00:00:03.000Z",
    },
    {
      role: "assistant",
      content: "Implemented.",
      timestamp: "2026-07-27T00:00:05.000Z",
    },
  ],
  diagnostics: [],
};

test("pairs tool calls and results while preserving timeline roles", () => {
  const timeline = buildTrajectoryTimeline(trajectory.records);
  assert.deepEqual(
    timeline.map((item) => item.type),
    ["message", "reasoning", "tool", "message"],
  );
  const tool = timeline[2];
  assert.equal(tool.type, "tool");
  if (tool.type === "tool") {
    assert.deepEqual(tool.args, { cmd: "rg --files" });
    assert.equal(tool.result, "src/App.tsx");
    assert.equal(tool.orphaned, false);
  }
});

test("keeps malformed tool arguments and unmatched results visible", () => {
  assert.equal(parseToolArguments("{broken"), "{broken");
  const timeline = buildTrajectoryTimeline([
    {
      role: "meta",
      source: "test",
    },
    {
      role: "tool",
      tool_call_id: "missing",
      content: "unmatched",
      timestamp: "2026-07-27T00:00:00.000Z",
    },
  ]);
  assert.equal(timeline[0]?.type, "tool");
  assert.equal(timeline[0]?.type === "tool" && timeline[0].orphaned, true);
});

test("keeps an unmatched result at its source position", () => {
  const timeline = buildTrajectoryTimeline([
    { role: "meta", source: "test" },
    {
      role: "user",
      content: "before",
      timestamp: "2026-07-27T00:00:00.000Z",
    },
    {
      role: "tool",
      tool_call_id: "missing",
      content: "orphan",
      timestamp: "2026-07-27T00:00:01.000Z",
    },
    {
      role: "assistant",
      content: "after",
      timestamp: "2026-07-27T00:00:02.000Z",
    },
  ]);
  assert.deepEqual(
    timeline.map((item) => item.type),
    ["message", "tool", "message"],
  );
});

test("coalesces adjacent messages while keeping tool calls outside groups", () => {
  const timeline = buildTrajectoryTimeline([
    { role: "meta", source: "test" },
    {
      role: "user",
      content: "First user fragment.",
      timestamp: "2026-07-27T00:00:00.000Z",
    },
    {
      role: "user",
      content: "Second user fragment.",
      timestamp: "2026-07-27T00:00:01.000Z",
    },
    {
      role: "assistant",
      content: "First assistant fragment.",
      timestamp: "2026-07-27T00:00:02.000Z",
    },
    {
      role: "assistant",
      content: "Second assistant fragment.",
      timestamp: "2026-07-27T00:00:03.000Z",
      tool_calls: [
        { id: "call-1", name: "read_file", args: '{"path":"README.md"}' },
      ],
    },
    {
      role: "tool",
      tool_call_id: "call-1",
      content: "Contents",
      timestamp: "2026-07-27T00:00:04.000Z",
    },
    {
      role: "assistant",
      content: "Assistant fragment after the tool.",
      timestamp: "2026-07-27T00:00:05.000Z",
    },
  ]);

  assert.deepEqual(
    timeline.map((item) => item.type),
    ["message", "message", "tool", "message"],
  );
  assert.equal(
    timeline[0]?.type === "message" && timeline[0].content,
    "First user fragment.\n\nSecond user fragment.",
  );
  assert.equal(
    timeline[1]?.type === "message" && timeline[1].content,
    "First assistant fragment.\n\nSecond assistant fragment.",
  );
  assert.equal(
    timeline[3]?.type === "message" && timeline[3].content,
    "Assistant fragment after the tool.",
  );
});

test("computes stats, duration, and metadata-aware search text", () => {
  assert.deepEqual(trajectoryStats(trajectory.records), {
    messages: 2,
    userMessages: 1,
    assistantMessages: 1,
    reasoningSteps: 1,
    toolCalls: 1,
    toolResults: 1,
    startedAt: "2026-07-27T00:00:00.000Z",
    endedAt: "2026-07-27T00:00:05.000Z",
    durationMs: 5000,
  });
  const search = trajectorySearchText(trajectory);
  assert.match(search, /feature\/renderer/);
  assert.match(search, /rg --files/);
  assert.match(search, /implemented/);
});
