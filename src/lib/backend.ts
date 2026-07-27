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
const demoParams = new URLSearchParams(window.location.search);
const demoMode = development === true && demoParams.get("demo") === "1";
// `?demo=1&welcome=1` starts the demo from an empty library so the
// first-launch welcome scan can be exercised in a browser.
const demoWelcome = demoMode && demoParams.get("welcome") === "1";

function demoDelay(): Promise<void> {
  return demoWelcome
    ? new Promise((resolve) => setTimeout(resolve, 700))
    : Promise.resolve();
}

const emptyState = (): LibraryState => ({
  version: 2,
  firstLaunch: true,
  sources: {},
});

export const backend = {
  async openMainWindow(): Promise<void> {
    if (!inTauri) {
      window.open(window.location.href, "_blank", "noopener");
      return;
    }
    return invoke<void>("open_main_window");
  },

  async loadLibrary(): Promise<LibraryState> {
    if (demoMode) {
      return demoWelcome ? emptyState() : structuredClone(demoLibrary);
    }
    if (!inTauri) return emptyState();
    return invoke<LibraryState>("load_library");
  },

  async syncSource(
    source: TrajectorySource,
    limit?: number,
  ): Promise<SourceLibrary> {
    if (demoMode) {
      await demoDelay();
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
