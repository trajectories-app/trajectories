import {
  Bot,
  Braces,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Feather,
  Hand,
  Layers3,
  LineSquiggle,
  Moon,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pi,
  RefreshCw,
  Search,
  Shell,
  Sparkles,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { TrajectoryRenderer } from "@trajectories/renderer";
import { TrajectoryFind } from "./TrajectoryFind";
import { backend } from "./lib/backend";
import { SOURCES, sourceDefinition } from "./lib/sources";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySummary,
  TrajectorySource,
} from "./types";

const SOURCE_ICONS: Record<TrajectorySource, LucideIcon> = {
  "claude-code": Sparkles,
  codex: Braces,
  "letta-code": Orbit,
  deepagents: Layers3,
  hermes: Feather,
  openclaw: Shell,
  openhands: Hand,
  pi: Pi,
};

type Theme = "dark" | "light";
type CopyStatus = "idle" | "copied" | "error";
const METADATA_COLLAPSED_KEY = "trajectories.metadataCollapsed";
const THEME_KEY = "trajectories.theme";
const RUNNING_IN_TAURI = "__TAURI_INTERNALS__" in window;
// The first launch normalizes a small recent slice per source before the
// full pass so the library is browsable within seconds instead of after a
// complete index of every local store.
const FIRST_LAUNCH_PREVIEW_LIMIT = 60;

function initialMetadataCollapsed() {
  try {
    return window.localStorage.getItem(METADATA_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function initialTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Fall through to the system preference.
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

function formatSessionDate(value: string | undefined) {
  if (!value) return "Unknown date";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== today.getFullYear()
      ? { year: "numeric" as const }
      : {}),
  }).format(date);
}

function trajectorySubtitle(trajectory: TrajectorySummary) {
  if (trajectory.cwd) {
    const parts = trajectory.cwd.split("/").filter(Boolean);
    return parts.at(-1) ?? trajectory.cwd;
  }
  return sourceDefinition(trajectory.source).label;
}

function isEmptyTrajectory(trajectory: TrajectorySummary) {
  return (
    trajectory.syncError?.includes(
      "did not contain any normalizable assistant records",
    ) === true ||
    trajectory.syncError?.includes(
      "did not contain any normalizable user records",
    ) === true
  );
}

function trajectoryTitle(trajectory: TrajectorySummary) {
  if (isEmptyTrajectory(trajectory)) {
    return "Empty trajectory";
  }
  return trajectory.title || trajectory.id;
}

function SourceIcon({
  source,
  size = 16,
}: {
  source: TrajectorySource;
  size?: number;
}) {
  const Icon = SOURCE_ICONS[source] ?? Bot;
  return <Icon size={size} strokeWidth={1.8} />;
}

function Spinner({ size = 15 }: { size?: number }) {
  return <RefreshCw className="spin" size={size} aria-hidden="true" />;
}

export default function App() {
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [source, setSource] = useState<TrajectorySource>("claude-code");
  const [selectedIds, setSelectedIds] = useState<
    Partial<Record<TrajectorySource, string>>
  >({});
  const [syncing, setSyncing] = useState<Set<TrajectorySource>>(new Set());
  const [globalSync, setGlobalSync] = useState(false);
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [sourcesVisible, setSourcesVisible] = useState(true);
  const [sessionsVisible, setSessionsVisible] = useState(true);
  const [showUnusedAgents, setShowUnusedAgents] = useState(false);
  const [metadataCollapsed, setMetadataCollapsed] = useState(
    initialMetadataCollapsed,
  );
  const [trajectoryScrollElement, setTrajectoryScrollElement] =
    useState<HTMLDivElement | null>(null);
  const [trajectoryFindOpen, setTrajectoryFindOpen] = useState(false);
  const [originalTrajectoryAvailable, setOriginalTrajectoryAvailable] =
    useState(false);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedTrajectory, setSelectedTrajectory] =
    useState<StoredTrajectory | null>(null);
  const [trajectoryError, setTrajectoryError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<{
    source: TrajectorySource;
    query: string;
    ids: Set<string>;
  } | null>(null);
  const [searchPending, setSearchPending] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const bootstrapStarted = useRef(false);
  const hasChosenInitialSource = useRef(false);
  const syncingRef = useRef<Set<TrajectorySource>>(new Set());
  const globalSyncRef = useRef(false);
  const copyResetTimer = useRef<number | undefined>(undefined);
  const copySequence = useRef(0);
  const skipNextSessionAutoScroll = useRef(false);
  const sessionSearchRef = useRef<HTMLInputElement>(null);

  const updateSource = useCallback((next: SourceLibrary) => {
    setLibrary((current) => {
      const base: LibraryState = current ?? {
        version: 2,
        firstLaunch: true,
        sources: {},
      };
      const sources = { ...base.sources, [next.source]: next };
      return {
        ...base,
        sources,
        firstLaunch: SOURCES.some((item) => sources[item.id] === undefined),
      };
    });
    if (next.trajectories.length) {
      setSelectedIds((current) =>
        current[next.source]
          ? current
          : { ...current, [next.source]: next.trajectories[0].id },
      );
    }
  }, []);

  const syncOne = useCallback(
    async (
      nextSource: TrajectorySource,
      limit?: number,
      fromGlobalRefresh = false,
    ) => {
      if (
        syncingRef.current.has(nextSource) ||
        (globalSyncRef.current && !fromGlobalRefresh)
      ) {
        return null;
      }
      syncingRef.current.add(nextSource);
      setSyncing((current) => new Set(current).add(nextSource));
      try {
        const result = await backend.syncSource(nextSource, limit);
        updateSource(result);
        if (
          result.trajectories.length > 0 &&
          !hasChosenInitialSource.current
        ) {
          hasChosenInitialSource.current = true;
          setSource(nextSource);
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setLibrary((current) => {
          if (!current) return current;
          const previous = current.sources[nextSource];
          return {
            ...current,
            sources: {
              ...current.sources,
              [nextSource]: {
                source: nextSource,
                trajectories: previous?.trajectories ?? [],
                syncedAt: previous?.syncedAt,
                complete: previous?.complete ?? false,
                error: message,
              },
            },
          };
        });
        return null;
      } finally {
        syncingRef.current.delete(nextSource);
        setSyncing((current) => {
          const next = new Set(current);
          next.delete(nextSource);
          return next;
        });
      }
    },
    [updateSource],
  );

  const syncAll = useCallback(
    async (limit?: number) => {
      if (globalSyncRef.current || syncingRef.current.size > 0) return;
      globalSyncRef.current = true;
      setGlobalSync(true);
      try {
        for (const item of SOURCES) {
          await syncOne(item.id, limit, true);
        }
      } finally {
        globalSyncRef.current = false;
        setGlobalSync(false);
      }
    },
    [syncOne],
  );

  useEffect(() => {
    let active = true;
    setFatalError(null);
    void backend
      .loadLibrary()
      .then((state) => {
        if (!active) return;
        setLibrary(state);
        const firstSource = SOURCES.find(
          (item) => (state.sources[item.id]?.trajectories.length ?? 0) > 0,
        );
        if (firstSource) {
          hasChosenInitialSource.current = true;
          setSource(firstSource.id);
        }
        setSelectedIds(
          Object.fromEntries(
            SOURCES.flatMap((item) => {
              const first = state.sources[item.id]?.trajectories[0];
              return first ? [[item.id, first.id]] : [];
            }),
          ),
        );
        if (!bootstrapStarted.current) {
          bootstrapStarted.current = true;
          const hasCachedTrajectories = SOURCES.some(
            (item) => (state.sources[item.id]?.trajectories.length ?? 0) > 0,
          );
          void (async () => {
            if (state.firstLaunch && !hasCachedTrajectories) {
              await syncAll(FIRST_LAUNCH_PREVIEW_LIMIT);
            }
            await syncAll();
          })();
        }
      })
      .catch((error) => {
        if (active) setFatalError(String(error));
      });
    return () => {
      active = false;
    };
  }, [loadAttempt, syncAll]);

  const visibleSources = useMemo(
    () =>
      SOURCES.filter((item) => {
        if (showUnusedAgents) return true;
        const current = library?.sources[item.id];
        return (
          current === undefined ||
          current.trajectories.length > 0 ||
          current.error !== undefined
        );
      }),
    [library, showUnusedAgents],
  );
  const sourceLibrary = library?.sources[source];
  const trajectories = sourceLibrary?.trajectories ?? [];
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = useMemo(
    () => {
      if (!normalizedQuery) return trajectories;
      if (
        searchResult?.source !== source ||
        searchResult.query !== normalizedQuery
      ) {
        return [];
      }
      return trajectories.filter((trajectory) =>
        searchResult.ids.has(trajectory.id),
      );
    },
    [normalizedQuery, searchResult, source, trajectories],
  );
  const selectedId = selectedIds[source];
  const selectedSummary =
    filtered.find((trajectory) => trajectory.id === selectedId) ??
    filtered[0];
  const sourceInfo = sourceDefinition(source);
  const sessionListRef = useRef<HTMLDivElement>(null);
  const sessionItemKey = useCallback(
    (index: number) => `${source}:${filtered[index]?.id ?? index}`,
    [filtered, source],
  );
  const getSessionScrollElement = useCallback(
    () => sessionListRef.current,
    [],
  );
  const sessionVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: filtered.length,
    enabled: sessionsVisible,
    estimateSize: () => 73,
    getItemKey: sessionItemKey,
    getScrollElement: getSessionScrollElement,
    overscan: 8,
  });

  useEffect(() => {
    if (!normalizedQuery) {
      setSearchResult(null);
      setSearchPending(false);
      setSearchError(null);
      return;
    }
    let active = true;
    setSearchPending(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      void backend
        .searchTrajectories(source, normalizedQuery)
        .then((ids) => {
          if (!active) return;
          setSearchResult({
            source,
            query: normalizedQuery,
            ids: new Set(ids),
          });
        })
        .catch((error) => {
          if (active) setSearchError(String(error));
        })
        .finally(() => {
          if (active) setSearchPending(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [normalizedQuery, source, sourceLibrary?.syncedAt]);

  useEffect(() => {
    let active = true;
    setTrajectoryError(null);
    if (!selectedSummary) {
      setSelectedTrajectory(null);
      return () => {
        active = false;
      };
    }
    // Background refreshes reload the record in place; only a change of the
    // selected session clears the pane, so open disclosures and the scroll
    // position survive an automatic sync of the visible source.
    const summaryId = selectedSummary.id;
    setSelectedTrajectory((current) =>
      current && current.id === summaryId && current.source === source
        ? current
        : null,
    );
    void backend
      .loadTrajectory(source, summaryId)
      .then((trajectory) => {
        if (!active) return;
        if (trajectory) {
          setSelectedTrajectory(trajectory);
        } else {
          setSelectedTrajectory(null);
          setTrajectoryError("The selected trajectory is no longer in the cache.");
        }
      })
      .catch((error) => {
        if (active) setTrajectoryError(String(error));
      });
    return () => {
      active = false;
    };
  }, [selectedSummary?.id, source, sourceLibrary?.syncedAt]);

  useEffect(() => {
    let active = true;
    setOriginalTrajectoryAvailable(false);
    if (!selectedTrajectory?.syncError) {
      return () => {
        active = false;
      };
    }
    void backend
      .originalTrajectoryAvailable(
        selectedTrajectory.source,
        selectedTrajectory.id,
      )
      .then((available) => {
        if (active) setOriginalTrajectoryAvailable(available);
      })
      .catch(() => {
        // Unavailable originals are intentionally omitted.
      });
    return () => {
      active = false;
    };
  }, [selectedTrajectory]);

  useEffect(() => {
    setQuery("");
  }, [source]);

  useEffect(() => {
    if (visibleSources.some((item) => item.id === source)) return;
    const firstVisible = visibleSources[0];
    if (firstVisible) {
      setSource(firstVisible.id);
      setSessionsVisible(true);
    }
  }, [source, visibleSources]);

  useEffect(() => {
    const cycleSource = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        !event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        visibleSources.length < 2
      ) {
        return;
      }
      const currentIndex = visibleSources.findIndex(
        (item) => item.id === source,
      );
      if (currentIndex < 0) return;
      event.preventDefault();
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex =
        (currentIndex + direction + visibleSources.length) %
        visibleSources.length;
      const nextSource = visibleSources[nextIndex];
      if (nextSource) {
        setSource(nextSource.id);
        setSessionsVisible(true);
      }
    };
    window.addEventListener("keydown", cycleSource);
    return () => window.removeEventListener("keydown", cycleSource);
  }, [source, visibleSources]);

  useEffect(() => {
    const focusSessionSearch = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "f" ||
        !event.shiftKey ||
        (!event.metaKey && !event.ctrlKey) ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      setSessionsVisible(true);
      window.requestAnimationFrame(() => {
        sessionSearchRef.current?.focus();
        sessionSearchRef.current?.select();
      });
    };
    window.addEventListener("keydown", focusSessionSearch);
    return () => window.removeEventListener("keydown", focusSessionSearch);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        METADATA_COLLAPSED_KEY,
        String(metadataCollapsed),
      );
    } catch {
      // The preference remains app-wide for this run when storage is unavailable.
    }
  }, [metadataCollapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // The appearance remains app-wide for this run when storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    trajectoryScrollElement?.scrollTo({ top: 0 });
  }, [source, selectedTrajectory?.id, trajectoryScrollElement]);

  useEffect(() => {
    setTrajectoryFindOpen(false);
  }, [source, selectedSummary?.id]);

  useEffect(() => {
    copySequence.current += 1;
    if (copyResetTimer.current !== undefined) {
      window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = undefined;
    }
    setCopyStatus("idle");
  }, [source, selectedSummary?.id]);

  useEffect(
    () => () => {
      copySequence.current += 1;
      if (copyResetTimer.current !== undefined) {
        window.clearTimeout(copyResetTimer.current);
      }
    },
    [],
  );

  useEffect(() => {
    sessionVirtualizer.measure();
  }, [source]);

  useEffect(() => {
    if (skipNextSessionAutoScroll.current) {
      skipNextSessionAutoScroll.current = false;
      return;
    }
    const selectedIndex = filtered.findIndex(
      (trajectory) => trajectory.id === selectedSummary?.id,
    );
    if (selectedIndex >= 0) {
      sessionVirtualizer.scrollToIndex(selectedIndex, { align: "start" });
    } else {
      sessionListRef.current?.scrollTo({ top: 0 });
    }
  }, [normalizedQuery, searchResult, selectedSummary?.id, source]);

  const selectSource = (next: TrajectorySource) => {
    setSource(next);
    setSessionsVisible(true);
  };

  const selectTrajectory = (trajectory: TrajectorySummary) => {
    if (trajectory.id !== selectedSummary?.id) {
      skipNextSessionAutoScroll.current = true;
    }
    setSelectedIds((current) => ({ ...current, [source]: trajectory.id }));
  };

  const copyTrajectory = async () => {
    if (!selectedTrajectory) return;
    const sequence = ++copySequence.current;
    let nextStatus: CopyStatus;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable");
      }
      await navigator.clipboard.writeText(
        JSON.stringify(selectedTrajectory.records, null, 2),
      );
      nextStatus = "copied";
    } catch {
      nextStatus = "error";
    }
    if (copySequence.current !== sequence) return;
    setCopyStatus(nextStatus);
    if (copyResetTimer.current !== undefined) {
      window.clearTimeout(copyResetTimer.current);
    }
    copyResetTimer.current = window.setTimeout(() => {
      setCopyStatus("idle");
      copyResetTimer.current = undefined;
    }, 1600);
  };

  const copyLabel =
    copyStatus === "copied"
      ? "Copied normalized trajectory"
      : copyStatus === "error"
        ? "Could not copy normalized trajectory"
        : "Copy normalized trajectory";

  const appClass = [
    "app-shell",
    `theme-${theme}`,
    sourcesVisible ? "" : "sources-collapsed",
    sessionsVisible ? "" : "sessions-collapsed",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={appClass}>
      <header className="titlebar" data-tauri-drag-region>
        <div className="titlebar-left" data-tauri-drag-region>
          <div
            className="traffic-light-space"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <button
            className="icon-button"
            aria-label={sourcesVisible ? "Hide sources" : "Show sources"}
            title={sourcesVisible ? "Hide sources" : "Show sources"}
            onClick={() => setSourcesVisible((value) => !value)}
          >
            {sourcesVisible ? (
              <PanelLeftClose size={16} />
            ) : (
              <PanelLeftOpen size={16} />
            )}
          </button>
          <button
            className={`icon-button ${sessionsVisible ? "toggled" : ""}`}
            aria-label={sessionsVisible ? "Hide sessions" : "Show sessions"}
            title={sessionsVisible ? "Hide sessions" : "Show sessions"}
            onClick={() => setSessionsVisible((value) => !value)}
          >
            {sessionsVisible ? (
              <PanelRightClose size={16} />
            ) : (
              <PanelRightOpen size={16} />
            )}
          </button>
        </div>
        <div className="titlebar-center" data-tauri-drag-region>
          <span className="app-mark" aria-hidden="true">
            <LineSquiggle size={13} />
          </span>
          <span className="wordmark">Trajectories</span>
          {globalSync ? (
            <span className="sync-status" role="status">
              <Spinner size={11} />
              Syncing {syncing.size ? `${syncing.size} source` : "sources"}
              {syncing.size === 1 ? "" : "s"}…
            </span>
          ) : null}
        </div>
        <div className="titlebar-right">
          <button
            className="icon-button"
            aria-label={`Use ${theme === "dark" ? "light" : "dark"} appearance`}
            title={`Use ${theme === "dark" ? "light" : "dark"} appearance`}
            onClick={() =>
              setTheme((value) => (value === "dark" ? "light" : "dark"))
            }
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </header>

      <main className="three-pane">
        <nav className="source-sidebar" aria-label="Coding agents">
          <div className="source-heading sidebar-heading-row">
            <h1>Agents</h1>
            <button
              className="header-action"
              title="Refresh all coding agents"
              disabled={globalSync || syncing.size > 0}
              onClick={() => void syncAll()}
            >
              <RefreshCw size={13} />
              Refresh all
            </button>
          </div>
          <div className="source-tabs">
            {visibleSources.map((item) => {
              const current = library?.sources[item.id];
              const active = item.id === source;
              const isSyncing = syncing.has(item.id);
              return (
                <div
                  key={item.id}
                  className={`source-tab ${active ? "selected" : ""}`}
                  style={
                    { "--source-accent": item.accent } as CSSProperties
                  }
                >
                  <button
                    className="source-select"
                    aria-current={active ? "page" : undefined}
                    onClick={() => selectSource(item.id)}
                  >
                    <span className="source-mark">
                      <SourceIcon source={item.id} />
                    </span>
                    <span className="source-name">{item.label}</span>
                    {isSyncing ? (
                      <Spinner size={12} />
                    ) : current?.error ? (
                      <span
                        className="source-error-dot"
                        title={current.error}
                        aria-label="Sync error"
                      />
                    ) : current ? (
                      <span className="source-count">
                        {current.trajectories.length}
                        {current.complete ? "" : "+"}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="source-options">
            <label>
              <input
                type="checkbox"
                checked={showUnusedAgents}
                onChange={(event) => setShowUnusedAgents(event.target.checked)}
              />
              <span className="source-option-checkbox" aria-hidden="true" />
              <span className="source-option-label">Show unused agents</span>
            </label>
          </div>
        </nav>

        <section className="session-pane" aria-label={`${sourceInfo.label} sessions`}>
          <div className="pane-heading session-heading">
            <div className="heading-title-row sidebar-heading-row">
              <h1>{sourceInfo.label}</h1>
              <div className="source-sync-controls">
                {sourceLibrary?.syncedAt ? (
                  <time
                    className="source-sync-state"
                    dateTime={sourceLibrary.syncedAt}
                    title={`Last refreshed ${new Date(
                      sourceLibrary.syncedAt,
                    ).toLocaleString()}`}
                  >
                    {sourceLibrary.complete
                      ? `Updated ${formatSessionDate(sourceLibrary.syncedAt)}`
                      : "Partial cache"}
                  </time>
                ) : null}
                <button
                  type="button"
                  className="header-action header-icon-action"
                  aria-label={`Refresh ${sourceInfo.label} sessions`}
                  title={`Refresh ${sourceInfo.label} sessions`}
                  disabled={globalSync || syncing.has(source)}
                  onClick={() => void syncOne(source)}
                >
                  <RefreshCw size={13} />
                </button>
              </div>
            </div>
            <label className="search-field">
              <Search size={13} aria-hidden="true" />
              <input
                ref={sessionSearchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={
                  sourceLibrary
                    ? `Search ${sourceLibrary.trajectories.length}${
                        sourceLibrary.complete ? "" : " cached"
                      } ${
                        sourceLibrary.trajectories.length === 1
                          ? "session"
                          : "sessions"
                      }`
                    : "Search sessions"
                }
                aria-label="Search sessions"
                title="Search sessions (⌘⇧F)"
              />
              {query ? (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <X size={12} />
                </button>
              ) : null}
            </label>
          </div>

          <div className="pane-banners">
            {library?.warning ? (
              <div className="cache-warning" role="status">
                {library.warning}
              </div>
            ) : null}

            {sourceLibrary?.error ? (
              <div className="source-error-banner" role="alert">
                <span>{sourceLibrary.error}</span>
                <button
                  disabled={globalSync || syncing.has(source)}
                  onClick={() => void syncOne(source)}
                >
                  Retry
                </button>
              </div>
            ) : null}
          </div>

          <div
            ref={sessionListRef}
            className="session-list"
            role="list"
            aria-label="Sessions"
            aria-busy={
              searchPending ||
              (!library && fatalError === null) ||
              syncing.has(source)
            }
          >
            {fatalError ? (
              <div className="pane-empty">
                <strong>Could not open the local library</strong>
                <span>{fatalError}</span>
                <button
                  className="primary-button"
                  onClick={() => setLoadAttempt((attempt) => attempt + 1)}
                >
                  Try again
                </button>
              </div>
            ) : !library || (syncing.has(source) && !sourceLibrary) ? (
              <div className="pane-empty">
                <Spinner size={18} />
                <strong>Finding local sessions…</strong>
                <span>Normalizing the latest trajectories from {sourceInfo.label}.</span>
              </div>
            ) : searchPending ? (
              <div className="pane-empty">
                <Spinner size={18} />
                <strong>Searching cached sessions…</strong>
              </div>
            ) : searchError ? (
              <div className="pane-empty" role="alert">
                <strong>Could not search cached sessions</strong>
                <span>{searchError}</span>
              </div>
            ) : filtered.length ? (
              <div
                className="session-virtual-list"
                role="presentation"
                style={{ height: sessionVirtualizer.getTotalSize() }}
              >
                {sessionVirtualizer.getVirtualItems().map((virtualRow) => {
                  const trajectory = filtered[virtualRow.index];
                  if (!trajectory) return null;
                  const active = trajectory.id === selectedSummary?.id;
                  return (
                    <div
                      key={virtualRow.key}
                      ref={sessionVirtualizer.measureElement}
                      className="session-virtual-item"
                      data-index={virtualRow.index}
                      role="listitem"
                      aria-posinset={virtualRow.index + 1}
                      aria-setsize={filtered.length}
                      style={{
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <button
                        className={`session-row ${
                          trajectory.syncError ? "has-sync-error" : ""
                        } ${active ? "selected" : ""}`}
                        aria-current={active ? "true" : undefined}
                        onClick={() => selectTrajectory(trajectory)}
                      >
                        <span className="session-row-top">
                          <strong>{trajectoryTitle(trajectory)}</strong>
                        </span>
                        <span className="session-row-bottom">
                          <time dateTime={trajectory.updatedAt}>
                            {formatSessionDate(trajectory.updatedAt)}
                          </time>
                          <span>{trajectorySubtitle(trajectory)}</span>
                          {trajectory.model ? (
                            <span className="row-model">{trajectory.model}</span>
                          ) : null}
                          {trajectory.syncError ? (
                            <span className="row-error">
                              Could not normalize
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="pane-empty">
                {normalizedQuery ? <Search size={20} /> : <SourceIcon source={source} size={22} />}
                <strong>
                  {normalizedQuery ? "No matching sessions" : `No ${sourceInfo.label} sessions`}
                </strong>
                <span>
                  {normalizedQuery
                    ? "Try a title, path, model, message, or tool name."
                    : "Discovered agent trajectories will appear here."}
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="content-pane" aria-label="Trajectory">
          {fatalError ? (
            <div className="content-empty" role="alert">
              <strong>Could not open the local library</strong>
              <span>{fatalError}</span>
              <button
                className="primary-button"
                onClick={() => setLoadAttempt((attempt) => attempt + 1)}
              >
                Try again
              </button>
            </div>
          ) : selectedSummary ? (
            <>
              <header className="content-heading">
                <div className="mobile-navigation">
                  {!sourcesVisible ? (
                    <button
                      className="icon-button"
                      aria-label="Show sources"
                      onClick={() => setSourcesVisible(true)}
                    >
                      <ChevronRight size={15} />
                    </button>
                  ) : null}
                  {!sessionsVisible ? (
                    <button
                      className="icon-button"
                      aria-label="Show sessions"
                      onClick={() => setSessionsVisible(true)}
                    >
                      <ChevronLeft size={15} />
                    </button>
                  ) : null}
                </div>
                <div className="content-title">
                  <span
                    className="content-source-mark"
                    style={
                      { "--source-accent": sourceInfo.accent } as CSSProperties
                    }
                  >
                    <SourceIcon source={source} size={14} />
                  </span>
                  <div>
                    <h2>{trajectoryTitle(selectedSummary)}</h2>
                    <p>
                      {sourceInfo.label}
                      <span>·</span>
                      <time dateTime={selectedSummary.updatedAt}>
                        {formatSessionDate(selectedSummary.updatedAt)}
                      </time>
                    </p>
                  </div>
                </div>
                <button
                  className={`icon-button${
                    copyStatus === "error" ? " copy-error" : ""
                  }`}
                  aria-label={copyLabel}
                  title={copyLabel}
                  disabled={!selectedTrajectory}
                  onClick={() => void copyTrajectory()}
                >
                  {copyStatus === "copied" ? (
                    <Check size={15} />
                  ) : copyStatus === "error" ? (
                    <X size={15} />
                  ) : (
                    <Copy size={15} />
                  )}
                </button>
                <span className="visually-hidden" role="status">
                  {copyStatus === "copied"
                    ? "Normalized trajectory copied"
                    : copyStatus === "error"
                      ? "Could not copy normalized trajectory"
                      : ""}
                </span>
              </header>
              <TrajectoryFind
                active={selectedTrajectory !== null}
                root={trajectoryScrollElement}
                resetKey={
                  selectedSummary
                    ? `${source}:${selectedSummary.id}`
                    : undefined
                }
                onOpenChange={setTrajectoryFindOpen}
              />
              <div
                ref={setTrajectoryScrollElement}
                className="trajectory-scroll"
                aria-busy={!selectedTrajectory && !trajectoryError}
              >
                {trajectoryError ? (
                  <div className="content-empty" role="alert">
                    <strong>Could not load this trajectory</strong>
                    <span>{trajectoryError}</span>
                  </div>
                ) : selectedTrajectory ? (
                  <TrajectoryRenderer
                    key={`${source}:${selectedTrajectory.id}`}
                    trajectory={selectedTrajectory}
                    assistantLabel={sourceInfo.label}
                    loadOriginalTrajectory={
                      originalTrajectoryAvailable
                        ? () =>
                            backend.loadOriginalTrajectory(
                              selectedTrajectory.source,
                              selectedTrajectory.id,
                            )
                        : undefined
                    }
                    onOpenUrl={RUNNING_IN_TAURI ? openUrl : undefined}
                    metadataCollapsed={metadataCollapsed}
                    onMetadataCollapsedChange={setMetadataCollapsed}
                    scrollElement={
                      trajectoryFindOpen ? undefined : trajectoryScrollElement
                    }
                  />
                ) : (
                  <div className="content-empty">
                    <Spinner size={18} />
                    <strong>Loading trajectory…</strong>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="content-empty">
              <span className="empty-glyph" aria-hidden="true">
                <LineSquiggle size={34} strokeWidth={1.5} />
              </span>
              <strong>Select a trajectory</strong>
              <span>
                Agent messages, reasoning, tool activity, and normalization
                metadata will appear here.
              </span>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
