import type { TrajectorySource } from "../types";

/**
 * A smart list is a saved session search: the agent it was created in plus
 * the query text (including any `model:`/`project:` tokens). Lists live in
 * localStorage — they are a view over the library, not new data.
 */
export interface SmartList {
  id: string;
  name: string;
  source: TrajectorySource;
  query: string;
}

const STORAGE_KEY = "trajectories.smartLists";

export function loadSmartLists(): SmartList[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is SmartList =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as SmartList).id === "string" &&
        typeof (entry as SmartList).name === "string" &&
        typeof (entry as SmartList).source === "string" &&
        typeof (entry as SmartList).query === "string",
    );
  } catch {
    return [];
  }
}

export function saveSmartLists(lists: SmartList[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lists));
  } catch {
    // Lists stay in memory for this run when storage is unavailable.
  }
}

export function newSmartListId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `list-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
