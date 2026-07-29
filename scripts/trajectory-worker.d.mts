import type { TrajectoryAgentLink, TrajectoryListing } from "../src/types";

export const SUPPORTED_SOURCES: string[];

export function deepAgentsDependenciesAvailable(python?: string): boolean;

export function subagentLink(
  source: string,
  listing: TrajectoryListing,
): TrajectoryAgentLink | undefined;

export function normalizeListing(
  source: string,
  listing: TrajectoryListing,
): Promise<{
  title: string;
  agent?: TrajectoryAgentLink;
  records: Array<Record<string, unknown>>;
}>;

export function deriveTitle(
  records: Array<
    Record<string, unknown> & { role?: string; content?: unknown }
  >,
  fallback: string,
): string;

export function assembleOpenHandsEvents(
  directory: string,
): Array<Record<string, unknown>>;

export function streamSource(
  source: string,
  limit: number | undefined,
  known: Map<string, string>,
  emit: (event: Record<string, unknown>) => Promise<void>,
  dependencies?: {
    deepAgentsDependenciesAvailable?: () => boolean | Promise<boolean>;
    discover?: (
      source: string,
      limit: number | undefined,
    ) => Promise<TrajectoryListing[]>;
    normalize?: (
      source: string,
      listing: TrajectoryListing,
    ) => Promise<Record<string, unknown>>;
  },
): Promise<{
  kind: string;
  source: string;
  syncedAt: string;
  complete: boolean;
  error?: string;
}>;
