import type { TrajectorySummary } from "../types";
import { cleanModelName } from "./modelNames";

/**
 * Session-list queries support `model:` and `project:` filter tokens next
 * to plain text. The tokens narrow the cached summaries locally; the plain
 * text still goes through the on-disk full-text index.
 */
export interface SessionQuery {
  /** Free text destined for the full-text search backend. */
  text: string;
  model?: string;
  project?: string;
}

const TOKEN_PATTERN = /(model|project|folder):(?:"([^"]*)"|(\S*))/gi;

export function parseSessionQuery(raw: string): SessionQuery {
  const query: SessionQuery = { text: "" };
  const remainder = raw.replace(
    TOKEN_PATTERN,
    (_match, key: string, quoted: string | undefined, bare: string | undefined) => {
      const value = (quoted ?? bare ?? "").trim().toLowerCase();
      if (value) {
        if (key.toLowerCase() === "model") query.model = value;
        else query.project = value;
      }
      return " ";
    },
  );
  query.text = remainder.replace(/\s+/g, " ").trim();
  return query;
}

export function hasStructuredFilters(query: SessionQuery): boolean {
  return query.model !== undefined || query.project !== undefined;
}

export function projectName(summary: TrajectorySummary): string | undefined {
  if (!summary.cwd) return undefined;
  return summary.cwd.split("/").filter(Boolean).at(-1) ?? summary.cwd;
}

export function matchesStructuredFilters(
  summary: TrajectorySummary,
  query: SessionQuery,
): boolean {
  if (query.model !== undefined) {
    const model = summary.model?.toLowerCase() ?? "";
    const cleaned = cleanModelName(summary.model)?.toLowerCase() ?? "";
    if (!model.includes(query.model) && !cleaned.includes(query.model)) {
      return false;
    }
  }
  if (query.project !== undefined) {
    const project = projectName(summary)?.toLowerCase() ?? "";
    const cwd = summary.cwd?.toLowerCase() ?? "";
    if (!project.includes(query.project) && !cwd.includes(query.project)) {
      return false;
    }
  }
  return true;
}
