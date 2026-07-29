import { trajectoryRefKey } from "./starredTrajectories";
import type { TrajectorySummary } from "../types";

export interface SessionTreeEntry {
  trajectory: TrajectorySummary;
  /** 0 for top-level sessions, 1 for agents nested beneath their parent. */
  depth: 0 | 1;
  /** Agent sessions attached beneath this entry. */
  agentCount: number;
  /** Whether an entry with attached agents currently shows them. */
  expanded: boolean;
  /** The parent's ref key, for nested agent entries. */
  groupKey?: string;
  /** For nested workflow agents: the run they belong to. */
  workflowRunId?: string;
  /** False only for agents hidden inside a collapsed group. */
  visible: boolean;
}

/** The collapse-group an agent session belongs to: its parent's ref key. */
export function agentGroupKey(
  trajectory: TrajectorySummary,
): string | undefined {
  return trajectory.agent
    ? trajectoryRefKey({
        source: trajectory.source,
        id: trajectory.agent.parentId,
      })
    : undefined;
}

/**
 * Arranges a session list into a one-level hierarchy: agent sessions attach
 * beneath the session that spawned them, in launch order, and follow it into
 * whatever diary or starred group it lands in. Every input session appears in
 * the result exactly once — agents whose parent is absent (deleted, filtered
 * out, other library), starred agents (which pin like any starred session),
 * and agents of parents that are themselves agents all stay top-level. With
 * `nest: false` (searching, the starred view) the list passes through flat so
 * matches are never hidden inside a collapsed group.
 */
export function arrangeSessionTree(
  sessions: TrajectorySummary[],
  options: {
    nest: boolean;
    starredKeys: Set<string>;
    expandedGroups: Set<string>;
  },
): SessionTreeEntry[] {
  const { nest, starredKeys, expandedGroups } = options;
  if (!nest) {
    return sessions.map((trajectory) => ({
      trajectory,
      depth: 0,
      agentCount: 0,
      expanded: false,
      visible: true,
    }));
  }

  const presentKeys = new Set(sessions.map(trajectoryRefKey));
  const nestableKeys = new Set<string>();
  for (const trajectory of sessions) {
    const key = trajectoryRefKey(trajectory);
    const groupKey = agentGroupKey(trajectory);
    if (
      groupKey !== undefined &&
      groupKey !== key &&
      presentKeys.has(groupKey) &&
      !starredKeys.has(key)
    ) {
      nestableKeys.add(key);
    }
  }

  const childrenByParent = new Map<string, TrajectorySummary[]>();
  const topLevel: TrajectorySummary[] = [];
  for (const trajectory of sessions) {
    const key = trajectoryRefKey(trajectory);
    const groupKey = agentGroupKey(trajectory);
    // An agent nests only beneath a top-level parent; anything murkier
    // (missing parent, agent-of-an-agent) stays a plain row rather than
    // disappearing inside an unreachable group.
    if (
      groupKey !== undefined &&
      nestableKeys.has(key) &&
      !nestableKeys.has(groupKey)
    ) {
      const children = childrenByParent.get(groupKey) ?? [];
      children.push(trajectory);
      childrenByParent.set(groupKey, children);
    } else {
      topLevel.push(trajectory);
    }
  }

  const entries: SessionTreeEntry[] = [];
  for (const trajectory of topLevel) {
    const key = trajectoryRefKey(trajectory);
    const children = childrenByParent.get(key) ?? [];
    const expanded = children.length > 0 && expandedGroups.has(key);
    entries.push({
      trajectory,
      depth: 0,
      agentCount: children.length,
      expanded,
      visible: true,
    });
    // Agents read in launch order beneath their parent; agents belonging to
    // one workflow run stay contiguous (runs ordered by their first agent),
    // after the interactively launched ones.
    const launchOrder = [...children].sort((left, right) =>
      (left.updatedAt ?? "").localeCompare(right.updatedAt ?? ""),
    );
    const direct: TrajectorySummary[] = [];
    const runs = new Map<string, TrajectorySummary[]>();
    for (const child of launchOrder) {
      const runId = child.agent?.workflowRunId;
      if (runId === undefined) {
        direct.push(child);
        continue;
      }
      const run = runs.get(runId) ?? [];
      run.push(child);
      runs.set(runId, run);
    }
    for (const child of [...direct, ...[...runs.values()].flat()]) {
      entries.push({
        trajectory: child,
        depth: 1,
        agentCount: 0,
        expanded: false,
        groupKey: key,
        workflowRunId: child.agent?.workflowRunId,
        visible: expanded,
      });
    }
  }
  return entries;
}
