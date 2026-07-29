import type { TrajectorySummary } from "../types";

export const HIDDEN_PROJECTS_KEY = "trajectories.hiddenProjects";

/**
 * Hidden projects are working directories the reader has filtered out of the
 * library. Entries are absolute paths; a session is hidden when its cwd is
 * the entry itself or anywhere beneath it, so hiding a project also hides
 * its worktrees and nested checkouts — and hiding a parent directory hides
 * every project inside it. Stored in the app origin only; no agent store is
 * ever modified.
 */
export function normalizeProjectPath(path: string): string {
  const trimmed = path.trim().replace(/\/+$/, "");
  return trimmed || "/";
}

export function projectPathLabel(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

export function isHiddenCwd(
  cwd: string | undefined,
  hiddenProjects: string[],
): boolean {
  if (!cwd) return false;
  const normalized = normalizeProjectPath(cwd);
  return hiddenProjects.some(
    (path) =>
      normalized === path ||
      normalized.startsWith(path === "/" ? path : `${path}/`),
  );
}

export function isHiddenTrajectory(
  trajectory: Pick<TrajectorySummary, "cwd">,
  hiddenProjects: string[],
): boolean {
  return isHiddenCwd(trajectory.cwd, hiddenProjects);
}

export function loadHiddenProjects(): string[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_PROJECTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "string" || !entry.trim()) continue;
      const path = normalizeProjectPath(entry);
      if (seen.has(path)) continue;
      seen.add(path);
      paths.push(path);
    }
    return paths;
  } catch {
    return [];
  }
}

export function saveHiddenProjects(paths: string[]): void {
  try {
    window.localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify(paths));
  } catch {
    // The filter remains active for this run when storage is unavailable.
  }
}
