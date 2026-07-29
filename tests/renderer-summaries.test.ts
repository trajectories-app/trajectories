import assert from "node:assert/strict";
import test from "node:test";
import { buildTrajectoryViewTimeline } from "../packages/trajectory-renderer/src/model";
import {
  clusterTitle,
  toolAction,
} from "../packages/trajectory-renderer/src/summaries";
import type {
  TrajectoryRecord,
  ToolTimelineItem,
} from "../packages/trajectory-renderer/src/types";
import { cleanModelName } from "../src/lib/modelNames";
import { parseSessionQuery } from "../src/lib/searchQuery";

function tool(
  name: string,
  args: unknown,
  result?: string,
): ToolTimelineItem {
  return {
    type: "tool",
    key: `tool-${name}`,
    id: `call-${name}`,
    name,
    args,
    rawArgs: JSON.stringify(args),
    result,
    timestamp: "2026-07-27T00:00:00.000Z",
    orphaned: false,
  };
}

test("consecutive tool calls cluster into one view item with durations on reasoning", () => {
  const records: TrajectoryRecord[] = [
    { role: "meta", source: "codex" },
    {
      role: "user",
      content: "Please look around.",
      timestamp: "2026-07-27T00:00:00.000Z",
    },
    {
      role: "reasoning",
      content: "Deciding where to look.",
      timestamp: "2026-07-27T00:00:01.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "a", name: "read_file", args: '{"path":"src/App.tsx"}' },
        { id: "b", name: "read_file", args: '{"path":"src/main.tsx"}' },
        { id: "c", name: "exec_command", args: '{"cmd":"npm test"}' },
      ],
      timestamp: "2026-07-27T00:00:13.000Z",
    },
    { role: "tool", tool_call_id: "a", content: "one", timestamp: "2026-07-27T00:00:14.000Z" },
    { role: "tool", tool_call_id: "b", content: "two", timestamp: "2026-07-27T00:00:15.000Z" },
    { role: "tool", tool_call_id: "c", content: "ok", timestamp: "2026-07-27T00:00:16.000Z" },
    {
      role: "assistant",
      content: "All done.",
      timestamp: "2026-07-27T00:00:20.000Z",
    },
  ];
  const view = buildTrajectoryViewTimeline(records);
  assert.deepEqual(
    view.map((item) => item.type),
    ["message", "reasoning", "tools", "message"],
  );
  const reasoning = view[1];
  assert.equal(reasoning.type === "reasoning" && reasoning.durationMs, 12_000);
  const cluster = view[2];
  assert.ok(cluster.type === "tools");
  if (cluster.type === "tools") {
    assert.equal(cluster.tools.length, 3);
    assert.equal(clusterTitle(cluster.tools), "Read 2 files, ran 1 command");
  }
});

test("tool actions summarize verb-first with human units", () => {
  assert.deepEqual(
    toolAction(tool("read_file", { path: "/Users/x/Code/app/src/App.tsx" }, "a\nb\nc")),
    {
      kind: "read",
      label: "Read src/App.tsx",
      detail: "/Users/x/Code/app/src/App.tsx",
      resultMeta: "3 lines",
    },
  );
  assert.equal(
    toolAction(tool("exec_command", { cmd: "npm test" }, "ok")).label,
    "Ran npm test",
  );
  assert.equal(
    toolAction(tool("web_fetch", { url: "https://github.com/letta-ai/trajectory" })).label,
    "Fetched github.com",
  );
  const edit = toolAction(
    tool("edit_file", {
      file_path: "src/App.tsx",
      old_string: "a",
      new_string: "a\nb",
    }),
  );
  assert.equal(edit.label, "Edited src/App.tsx");
  assert.equal(edit.resultMeta, "+2 −1");
  assert.deepEqual(edit.diff, { removed: ["a"], added: ["a", "b"] });
  assert.equal(
    toolAction(tool("mcp__github__get_me", {})).label,
    "Get me",
  );
});

test("agent launches and follow-up messages summarize as agent actions", () => {
  const launch = toolAction(
    tool("Task", { description: "Audit the worker", prompt: "…" }),
  );
  assert.equal(launch.kind, "agent");
  assert.equal(launch.label, "Ran an agent — Audit the worker");

  const message = toolAction(
    tool("SendMessage", {
      to: "a4206d04a9575f0e8",
      summary: "Fix: icons need scaleAspectFit",
      message: "The change didn't actually enlarge the icons…",
    }),
  );
  assert.equal(message.kind, "agent");
  assert.equal(message.label, "Messaged an agent — Fix: icons need scaleAspectFit");

  const bare = toolAction(tool("send_message", { to: "a1" }));
  assert.equal(bare.kind, "agent");
  assert.equal(bare.label, "Messaged an agent");
});

test("workflow launches summarize by workflow name from args or script meta", () => {
  const named = toolAction(
    tool("Workflow", { name: "deep-research", args: "the question" }),
  );
  assert.equal(named.kind, "agent");
  assert.equal(named.label, "Ran a workflow — deep-research");

  const inline = toolAction(
    tool("Workflow", {
      script:
        "export const meta = {\n  name: 'find-flaky-tests',\n  description: 'Find flaky tests',\n}\nphase('Scan')",
    }),
  );
  assert.equal(inline.label, "Ran a workflow — find-flaky-tests");

  assert.equal(toolAction(tool("Workflow", {})).label, "Ran a workflow");
});

test("model identifiers clean up for display", () => {
  assert.equal(cleanModelName("moonshotai/kimi-k2.6"), "Kimi K2.6");
  assert.equal(cleanModelName("claude-opus-4-8"), "Opus 4.8");
  assert.equal(cleanModelName("claude-3-5-sonnet"), "Sonnet 3.5");
  assert.equal(cleanModelName("gpt-5.3-codex"), "GPT 5.3 Codex");
  assert.equal(cleanModelName("gemma4:12b"), "Gemma 4 12b");
  assert.equal(cleanModelName(undefined), undefined);
});

test("session queries split filter tokens from full-text terms", () => {
  assert.deepEqual(parseSessionQuery("portal provider"), {
    text: "portal provider",
  });
  assert.deepEqual(parseSessionQuery("model:kimi project:qmux portal"), {
    text: "portal",
    model: "kimi",
    project: "qmux",
  });
  assert.deepEqual(parseSessionQuery('project:"my app"'), {
    text: "",
    project: "my app",
  });
});
