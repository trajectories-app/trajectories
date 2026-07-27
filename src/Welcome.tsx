import { Check, ChevronRight, LineSquiggle, RefreshCw } from "lucide-react";
import { SOURCES } from "./lib/sources";
import { SourceIcon } from "./lib/sourceIcons";
import type { LibraryState, TrajectorySource } from "./types";

/**
 * The welcome page: names what the app is about to do, shows
 * each agent's sessions arriving live, and lets the user start browsing
 * while the rest of the library imports in the background.
 */
export function Welcome({
  library,
  syncing,
  onDone,
}: {
  library: LibraryState | null;
  syncing: Set<TrajectorySource>;
  onDone: () => void;
}) {
  const anyFound = SOURCES.some(
    (item) => (library?.sources[item.id]?.trajectories.length ?? 0) > 0,
  );
  return (
    <main className="welcome-page" aria-labelledby="welcome-title">
      <div className="welcome-card">
        <span className="welcome-mark" aria-hidden="true">
          <LineSquiggle size={26} />
        </span>
        <h2 id="welcome-title">Welcome to Trajectories</h2>
        <p>
          Your coding agents keep a record of every session on this Mac.
          Trajectories gathers them into one library. Nothing is uploaded or
          changed.
        </p>
        <div className="welcome-scan" role="status" aria-label="Import progress">
          {SOURCES.map((item) => {
            const current = library?.sources[item.id];
            const count = current?.trajectories.length ?? 0;
            const isSyncing = syncing.has(item.id);
            const state = isSyncing
              ? "importing"
              : current === undefined
                ? "waiting"
                : count > 0
                  ? "found"
                  : "none";
            return (
              <div
                key={item.id}
                className={`welcome-scan-row is-${state}`}
              >
                <span className="welcome-scan-mark">
                  <SourceIcon source={item.id} size={13} />
                </span>
                <span className="welcome-scan-name">{item.label}</span>
                <span className="welcome-scan-state">
                  {state === "importing" ? (
                    <>
                      <RefreshCw className="spin" size={11} aria-hidden="true" />
                      importing…
                    </>
                  ) : state === "found" ? (
                    <>
                      <Check size={12} aria-hidden="true" />
                      {count.toLocaleString()}
                      {current?.complete ? "" : "+"} session
                      {count === 1 ? "" : "s"}
                    </>
                  ) : state === "none" ? (
                    "none found"
                  ) : (
                    "waiting…"
                  )}
                </span>
              </div>
            );
          })}
        </div>
        <button type="button" className="welcome-start" onClick={onDone}>
          {anyFound ? "Start browsing" : "Open the library"}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        <span className="welcome-hint">
          You can browse while the rest imports.
        </span>
      </div>
    </main>
  );
}
