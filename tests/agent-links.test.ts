import assert from "node:assert/strict";
import test from "node:test";
import { agentCallTargets, agentLaunchLabel } from "../src/lib/agentLinks";
import type { NormalizedRecord, TrajectorySummary } from "../src/types";

function child(
  id: string,
  agent: NonNullable<TrajectorySummary["agent"]>,
): TrajectorySummary {
  return { id, source: "claude-code", title: id, agent };
}

const worker = child("a111", {
  parentId: "parent",
  agentType: "Explore",
  description: "Audit the worker",
  toolUseId: "toolu_spawn_worker",
});
const planner = child("a222", {
  parentId: "parent",
  agentType: "Plan",
  toolUseId: "toolu_spawn_planner",
});

function assistantCalls(
  calls: Array<{ id: string; name: string; args: string }>,
): NormalizedRecord {
  return {
    role: "assistant",
    content: null,
    tool_calls: calls,
    timestamp: "2026-07-27T00:00:00.000Z",
  };
}

test("spawn calls resolve from summaries alone, before the transcript loads", () => {
  const targets = agentCallTargets(undefined, [worker, planner]);
  assert.equal(targets.get("toolu_spawn_worker"), worker);
  assert.equal(targets.get("toolu_spawn_planner"), planner);
  assert.equal(targets.size, 2);
});

test("follow-up SendMessage calls link to the agent they address", () => {
  const records: NormalizedRecord[] = [
    { role: "meta", source: "claude-code" },
    assistantCalls([
      {
        id: "toolu_msg_1",
        name: "SendMessage",
        args: '{"to":"a111","summary":"More to audit","message":"…"}',
      },
      // `recipient` alone is enough.
      {
        id: "toolu_msg_2",
        name: "mcp__harness__send_message",
        args: '{"recipient":"a222","content":"…"}',
      },
      // Messages to unknown agents, non-message tools mentioning an agent
      // id, and unparseable args all stay unlinked.
      {
        id: "toolu_msg_other",
        name: "SendMessage",
        args: '{"to":"a999","message":"…"}',
      },
      {
        id: "toolu_bash",
        name: "Bash",
        args: '{"command":"echo a111","to":"a111"}',
      },
      { id: "toolu_bad", name: "SendMessage", args: "not json" },
    ]),
  ];
  const targets = agentCallTargets(records, [worker, planner]);
  assert.equal(targets.get("toolu_spawn_worker"), worker);
  assert.equal(targets.get("toolu_msg_1"), worker);
  assert.equal(targets.get("toolu_msg_2"), planner);
  assert.equal(targets.size, 4);
});

test("labels prefer the launch description, then agent type, then title", () => {
  assert.equal(agentLaunchLabel(worker), "Audit the worker");
  assert.equal(agentLaunchLabel(planner), "Plan");
  assert.equal(
    agentLaunchLabel(child("a333", { parentId: "parent" })),
    "a333",
  );
});
