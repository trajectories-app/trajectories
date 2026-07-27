import { invoke } from "@tauri-apps/api/core";
import { demoLibrary } from "./demo";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySource,
} from "../types";

const inTauri = "__TAURI_INTERNALS__" in window;
const development = (
  import.meta as ImportMeta & { env?: { DEV?: boolean } }
).env?.DEV;
const demoMode =
  development === true &&
  new URLSearchParams(window.location.search).get("demo") === "1";

const emptyState = (): LibraryState => ({
  version: 2,
  firstLaunch: true,
  sources: {},
});

export const backend = {
  async loadLibrary(): Promise<LibraryState> {
    if (demoMode) return structuredClone(demoLibrary);
    if (!inTauri) return emptyState();
    return invoke<LibraryState>("load_library");
  },

  async syncSource(
    source: TrajectorySource,
    limit?: number,
  ): Promise<SourceLibrary> {
    if (demoMode) {
      return (
        structuredClone(demoLibrary.sources[source]) ?? {
          source,
          trajectories: [],
          complete: limit === undefined,
        }
      );
    }
    if (!inTauri) {
      return { source, trajectories: [], complete: limit === undefined };
    }
    return invoke<SourceLibrary>("sync_source", { source, limit });
  },

  async loadOriginalTrajectory(
    source: TrajectorySource,
    trajectoryId: string,
  ): Promise<string | null> {
    if (demoMode || !inTauri) return null;
    return invoke<string | null>("load_original_trajectory", {
      source,
      trajectoryId,
    });
  },

  async originalTrajectoryAvailable(
    source: TrajectorySource,
    trajectoryId: string,
  ): Promise<boolean> {
    if (demoMode) return false;
    if (!inTauri) return false;
    return invoke<boolean>("original_trajectory_available", {
      source,
      trajectoryId,
    });
  },

  async loadTrajectory(
    source: TrajectorySource,
    trajectoryId: string,
  ): Promise<StoredTrajectory | null> {
    if (demoMode) {
      return (
        structuredClone(demoLibrary.sources[source]?.trajectories ?? []).find(
          (trajectory) => trajectory.id === trajectoryId,
        ) ?? null
      ) as StoredTrajectory | null;
    }
    if (!inTauri) return null;
    return invoke<StoredTrajectory | null>("load_trajectory", {
      source,
      trajectoryId,
    });
  },

  async searchTrajectories(
    source: TrajectorySource,
    query: string,
  ): Promise<string[]> {
    if (demoMode) {
      const normalized = query.trim().toLowerCase();
      return (demoLibrary.sources[source]?.trajectories ?? [])
        .filter((trajectory) =>
          JSON.stringify(trajectory).toLowerCase().includes(normalized),
        )
        .map((trajectory) => trajectory.id);
    }
    if (!inTauri || !query.trim()) return [];
    return invoke<string[]>("search_trajectories", { source, query });
  },
};
