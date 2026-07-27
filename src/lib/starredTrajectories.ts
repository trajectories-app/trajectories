import { isTrajectorySource } from "./sources";
import type { TrajectorySource, TrajectorySummary } from "../types";

export const STARRED_TRAJECTORIES_KEY = "trajectories.starredTrajectories";

/**
 * Starred state belongs to the Trajectories UI. Store only stable references
 * in the app origin so no agent-owned database, transcript, or cache format is
 * ever modified.
 */
export interface StarredTrajectoryRef {
  source: TrajectorySource;
  id: string;
}

export function trajectoryRefKey({
  source,
  id,
}: Pick<TrajectorySummary, "source" | "id">): string {
  return `${source}:${id}`;
}

export function loadStarredTrajectories(): StarredTrajectoryRef[] {
  try {
    const raw = window.localStorage.getItem(STARRED_TRAJECTORIES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((entry): entry is StarredTrajectoryRef => {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as StarredTrajectoryRef).source !== "string" ||
        !isTrajectorySource((entry as StarredTrajectoryRef).source) ||
        typeof (entry as StarredTrajectoryRef).id !== "string" ||
        (entry as StarredTrajectoryRef).id.trim().length === 0
      ) {
        return false;
      }
      const key = trajectoryRefKey(entry as StarredTrajectoryRef);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  } catch {
    return [];
  }
}

export function saveStarredTrajectories(
  trajectories: StarredTrajectoryRef[],
): void {
  try {
    window.localStorage.setItem(
      STARRED_TRAJECTORIES_KEY,
      JSON.stringify(trajectories),
    );
  } catch {
    // Starred state remains available for this run when storage is unavailable.
  }
}
