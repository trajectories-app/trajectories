import assert from "node:assert/strict";
import test from "node:test";
import { arrangeSessionTree, agentGroupKey } from "../src/lib/sessionTree";
import type { TrajectorySummary } from "../src/types";

function session(
  id: string,
  updatedAt: string,
  agent?: TrajectorySummary["agent"],
): TrajectorySummary {
  return {
    id,
    source: "claude-code",
    updatedAt,
    title: id,
    ...(agent ? { agent } : {}),
  };
}

const parent = session("parent", "2026-07-27T12:00:00.000Z");
const earlyAgent = session("agent-1", "2026-07-27T11:10:00.000Z", {
  parentId: "parent",
  agentType: "Explore",
  toolUseId: "toolu_1",
});
const lateAgent = session("agent-2", "2026-07-27T11:40:00.000Z", {
  parentId: "parent",
  agentType: "Plan",
  toolUseId: "toolu_2",
});
const other = session("other", "2026-07-26T09:00:00.000Z");
const orphanAgent = session("agent-orphan", "2026-07-25T09:00:00.000Z", {
  parentId: "deleted-session",
});

test("agents nest beneath their parent in launch order and hide when collapsed", () => {
  const entries = arrangeSessionTree(
    [parent, lateAgent, earlyAgent, other],
    { nest: true, starredKeys: new Set(), expandedGroups: new Set() },
  );
  assert.deepEqual(
    entries.map((entry) => [entry.trajectory.id, entry.depth, entry.visible]),
    [
      ["parent", 0, true],
      ["agent-1", 1, false],
      ["agent-2", 1, false],
      ["other", 0, true],
    ],
  );
  assert.equal(entries[0].agentCount, 2);
  assert.equal(entries[0].expanded, false);
  assert.equal(entries[1].groupKey, "claude-code:parent");

  const expanded = arrangeSessionTree([parent, lateAgent, earlyAgent, other], {
    nest: true,
    starredKeys: new Set(),
    expandedGroups: new Set(["claude-code:parent"]),
  });
  assert.ok(expanded[0].expanded);
  assert.ok(expanded.every((entry) => entry.visible));
});

test("agents without a visible parent stay top-level", () => {
  const entries = arrangeSessionTree(
    [earlyAgent, orphanAgent, other],
    { nest: true, starredKeys: new Set(), expandedGroups: new Set() },
  );
  assert.deepEqual(
    entries.map((entry) => [entry.trajectory.id, entry.depth]),
    [
      ["agent-1", 0],
      ["agent-orphan", 0],
      ["other", 0],
    ],
  );
  assert.ok(entries.every((entry) => entry.visible));
});

test("starred agents pin as their own rows instead of nesting", () => {
  const entries = arrangeSessionTree(
    [earlyAgent, parent, lateAgent],
    {
      nest: true,
      starredKeys: new Set(["claude-code:agent-1"]),
      expandedGroups: new Set(),
    },
  );
  assert.deepEqual(
    entries.map((entry) => [entry.trajectory.id, entry.depth]),
    [
      ["agent-1", 0],
      ["parent", 0],
      ["agent-2", 1],
    ],
  );
  assert.equal(entries[1].agentCount, 1);
});

test("searching flattens the tree so no match hides inside a collapsed group", () => {
  const entries = arrangeSessionTree(
    [parent, earlyAgent],
    { nest: false, starredKeys: new Set(), expandedGroups: new Set() },
  );
  assert.deepEqual(
    entries.map((entry) => [entry.trajectory.id, entry.depth, entry.visible]),
    [
      ["parent", 0, true],
      ["agent-1", 0, true],
    ],
  );
  assert.equal(entries[0].agentCount, 0);
});

test("degenerate links keep every session reachable", () => {
  const selfLinked = session("loop", "2026-07-27T10:00:00.000Z", {
    parentId: "loop",
  });
  // An agent whose "parent" is itself an agent stays top-level rather than
  // nesting beneath a row that can never expand it.
  const agentParent = session("agent-mid", "2026-07-27T10:30:00.000Z", {
    parentId: "parent",
  });
  const agentOfAgent = session("agent-leaf", "2026-07-27T10:31:00.000Z", {
    parentId: "agent-mid",
  });
  const entries = arrangeSessionTree(
    [selfLinked, parent, agentParent, agentOfAgent],
    { nest: true, starredKeys: new Set(), expandedGroups: new Set() },
  );
  assert.deepEqual(
    entries.map((entry) => [entry.trajectory.id, entry.depth]).sort(),
    [
      ["agent-leaf", 0],
      ["agent-mid", 1],
      ["loop", 0],
      ["parent", 0],
    ],
  );
});

test("workflow agents stay contiguous per run, after interactive agents", () => {
  const runOneEarly = session("wf-1a", "2026-07-27T11:05:00.000Z", {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_one",
  });
  const runOneLate = session("wf-1b", "2026-07-27T11:45:00.000Z", {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_one",
  });
  const runTwo = session("wf-2a", "2026-07-27T11:20:00.000Z", {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_two",
  });
  // Interleaved by time: wf-1a (11:05), agent-1 (11:10), wf-2a (11:20),
  // agent-2 (11:40), wf-1b (11:45).
  const entries = arrangeSessionTree(
    [parent, runOneLate, runTwo, lateAgent, earlyAgent, runOneEarly],
    {
      nest: true,
      starredKeys: new Set(),
      expandedGroups: new Set(["claude-code:parent"]),
    },
  );
  assert.deepEqual(
    entries.map((entry) => [entry.trajectory.id, entry.workflowRunId]),
    [
      ["parent", undefined],
      ["agent-1", undefined],
      ["agent-2", undefined],
      ["wf-1a", "wf_one"],
      ["wf-1b", "wf_one"],
      ["wf-2a", "wf_two"],
    ],
  );
  assert.equal(entries[0].agentCount, 5);
});

test("agentGroupKey names the parent's ref key", () => {
  assert.equal(agentGroupKey(earlyAgent), "claude-code:parent");
  assert.equal(agentGroupKey(parent), undefined);
});
