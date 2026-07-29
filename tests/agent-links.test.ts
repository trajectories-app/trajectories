import assert from "node:assert/strict";
import test from "node:test";
import {
  agentCallTargets,
  agentLaunchLabel,
  agentTypeLabel,
  workflowCallId,
} from "../src/lib/agentLinks";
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
  assert.equal(targets.get("toolu_spawn_worker")?.target, worker);
  assert.equal(
    targets.get("toolu_spawn_worker")?.label,
    "Audit the worker",
  );
  assert.equal(targets.get("toolu_spawn_planner")?.target, planner);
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
  assert.equal(targets.get("toolu_spawn_worker")?.target, worker);
  assert.equal(targets.get("toolu_msg_1")?.target, worker);
  assert.equal(targets.get("toolu_msg_2")?.target, planner);
  assert.equal(targets.size, 4);
});

test("workflow launches link to their run's first agent", () => {
  const late = child("a333", {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_run1",
  });
  late.updatedAt = "2026-07-27T00:20:00.000Z";
  const early = child("a444", {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_run1",
  });
  early.updatedAt = "2026-07-27T00:10:00.000Z";
  const records: NormalizedRecord[] = [
    assistantCalls([
      { id: "toolu_wf", name: "Workflow", args: '{"name":"deep-research"}' },
    ]),
    {
      role: "tool",
      tool_call_id: "toolu_wf",
      content:
        "Workflow launched in background.\nTranscript dir: /store/projects/p/parent/subagents/workflows/wf_run1",
      timestamp: "2026-07-27T00:00:01.000Z",
    },
  ];
  assert.equal(workflowCallId(records, "wf_run1"), "toolu_wf");
  assert.equal(workflowCallId(records, "wf_other"), undefined);
  assert.equal(workflowCallId(undefined, "wf_run1"), undefined);

  const targets = agentCallTargets(records, [worker, late, early]);
  assert.equal(targets.get("toolu_wf")?.target, early);
  assert.equal(targets.get("toolu_wf")?.label, "2 workflow agents");
  assert.equal(targets.get("toolu_spawn_worker")?.target, worker);
});

test("labels prefer the launch description, then agent type, then title", () => {
  assert.equal(agentLaunchLabel(worker), "Audit the worker");
  assert.equal(agentLaunchLabel(planner), "Plan");
  assert.equal(
    agentLaunchLabel(child("a333", { parentId: "parent" })),
    "a333",
  );
  assert.equal(agentTypeLabel(worker.agent!), "Explore agent");
  assert.equal(
    agentTypeLabel({ parentId: "p", agentType: "workflow-subagent" }),
    "Workflow agent",
  );
  assert.equal(agentTypeLabel({ parentId: "p" }), "Agent");
});
