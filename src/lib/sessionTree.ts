import { trajectoryRefKey } from "./starredTrajectories";
import type { TrajectorySummary } from "../types";

export interface SessionTreeEntry {
  trajectory: TrajectorySummary;
  /** 0 for top-level sessions; each agent level nests one deeper. */
  depth: number;
  /** Agent sessions attached directly beneath this entry. */
  agentCount: number;
  /** Whether an entry with attached agents currently shows them. */
  expanded: boolean;
  /** The spawner's ref key, for nested agent entries. */
  groupKey?: string;
  /** For nested workflow agents: the run they belong to. */
  workflowRunId?: string;
  /** False only for agents hidden inside a collapsed group. */
  visible: boolean;
}

/** The collapse-group an agent session belongs to: its spawner's ref key. */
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
 * Arranges a session list into a tree: agent sessions attach beneath the
 * session — or agent — that spawned them, in launch order, and follow their
 * top-level ancestor into whatever diary or starred group it lands in.
 * Agents belonging to one workflow run stay contiguous, after directly
 * launched agents. Every input session appears in the result exactly once —
 * agents whose spawner is absent (deleted, filtered out, other library),
 * starred agents (which pin like any starred session), and agents whose
 * parent links form a cycle all become top-level. With `nest: false`
 * (searching, the starred view) the list passes through flat so matches are
 * never hidden inside a collapsed group.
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

  const byKey = new Map(
    sessions.map((trajectory) => [trajectoryRefKey(trajectory), trajectory]),
  );
  const parentOf = new Map<string, string>();
  for (const trajectory of sessions) {
    const key = trajectoryRefKey(trajectory);
    const groupKey = agentGroupKey(trajectory);
    if (
      groupKey !== undefined &&
      groupKey !== key &&
      byKey.has(groupKey) &&
      !starredKeys.has(key)
    ) {
      parentOf.set(key, groupKey);
    }
  }
  // Corrupt links could form a cycle; the entry that would close one
  // becomes top-level so every session stays reachable.
  for (const key of [...parentOf.keys()]) {
    const seen = new Set([key]);
    let ancestor = parentOf.get(key);
    while (ancestor !== undefined) {
      if (seen.has(ancestor)) {
        parentOf.delete(key);
        break;
      }
      seen.add(ancestor);
      ancestor = parentOf.get(ancestor);
    }
  }

  const childrenByParent = new Map<string, TrajectorySummary[]>();
  const topLevel: TrajectorySummary[] = [];
  for (const trajectory of sessions) {
    const parentKey = parentOf.get(trajectoryRefKey(trajectory));
    if (parentKey === undefined) {
      topLevel.push(trajectory);
      continue;
    }
    const children = childrenByParent.get(parentKey) ?? [];
    children.push(trajectory);
    childrenByParent.set(parentKey, children);
  }

  // Agents read in launch order beneath their spawner; one workflow run's
  // agents stay contiguous (runs ordered by their first agent), after the
  // directly launched ones.
  const orderChildren = (children: TrajectorySummary[]) => {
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
    return [...direct, ...[...runs.values()].flat()];
  };

  const entries: SessionTreeEntry[] = [];
  const emit = (
    trajectory: TrajectorySummary,
    depth: number,
    visible: boolean,
  ) => {
    const key = trajectoryRefKey(trajectory);
    const children = orderChildren(childrenByParent.get(key) ?? []);
    const expanded = children.length > 0 && expandedGroups.has(key);
    entries.push({
      trajectory,
      depth,
      agentCount: children.length,
      expanded,
      ...(depth > 0
        ? {
            groupKey: parentOf.get(key),
            workflowRunId: trajectory.agent?.workflowRunId,
          }
        : {}),
      visible,
    });
    for (const child of children) {
      emit(child, depth + 1, visible && expanded);
    }
  };
  for (const trajectory of topLevel) {
    emit(trajectory, 0, true);
  }
  return entries;
}
