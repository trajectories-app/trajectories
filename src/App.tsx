import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  LineSquiggle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Star,
  Sun,
  X,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { TrajectoryRenderer, trajectoryStats } from "@trajectories/renderer";
import { CommandPalette, type PaletteAction, type PaletteSession } from "./CommandPalette";
import { Inspector } from "./Inspector";
import { TrajectoryFind } from "./TrajectoryFind";
import { Welcome } from "./Welcome";
import { backend } from "./lib/backend";
import { cleanModelName } from "./lib/modelNames";
import {
  hasStructuredFilters,
  matchesStructuredFilters,
  parseSessionQuery,
  projectName,
} from "./lib/searchQuery";
import {
  loadSmartLists,
  newSmartListId,
  saveSmartLists,
  type SmartList,
} from "./lib/smartLists";
import { SOURCES, sourceDefinition } from "./lib/sources";
import { SourceIcon } from "./lib/sourceIcons";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySummary,
  TrajectorySource,
} from "./types";

type Theme = "dark" | "light";
type CopyStatus = "idle" | "copied" | "error";
const THEME_KEY = "trajectories.theme";
const INSPECTOR_KEY = "trajectories.inspector";
const WELCOME_KEY = "trajectories.welcomed";
const SOURCE_PANE_WIDTH_KEY = "trajectories.source-pane-width";
const SESSION_PANE_WIDTH_KEY = "trajectories.session-pane-width";
const SOURCE_PANE_MIN_WIDTH = 168;
const SOURCE_PANE_MAX_WIDTH = 320;
const SESSION_PANE_MIN_WIDTH = 240;
const SESSION_PANE_MAX_WIDTH = 480;
const SOURCE_PANE_DEFAULT_WIDTH = 222;
const SESSION_PANE_DEFAULT_WIDTH = 324;
const COMPACT_SOURCE_PANE_DEFAULT_WIDTH = 202;
const COMPACT_SESSION_PANE_DEFAULT_WIDTH = 290;
const COMPACT_LAYOUT_BREAKPOINT = 980;
const CONTENT_PANE_MIN_WIDTH = 380;
const COMPACT_CONTENT_PANE_MIN_WIDTH = 340;
const PANE_RESIZE_STEP = 12;
const RUNNING_IN_TAURI = "__TAURI_INTERNALS__" in window;
// The first launch normalizes a small recent slice per source before the
// full pass so the library is browsable within seconds instead of after a
// complete index of every local store.
const FIRST_LAUNCH_PREVIEW_LIMIT = 60;

interface PaneWidths {
  sources: number;
  sessions: number;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function paneWidthBudget(viewportWidth: number) {
  const contentWidth =
    viewportWidth <= COMPACT_LAYOUT_BREAKPOINT
      ? COMPACT_CONTENT_PANE_MIN_WIDTH
      : CONTENT_PANE_MIN_WIDTH;
  return Math.max(
    SOURCE_PANE_MIN_WIDTH + SESSION_PANE_MIN_WIDTH,
    viewportWidth - contentWidth,
  );
}

function fitPaneWidths(widths: PaneWidths, viewportWidth: number): PaneWidths {
  let sources = clamp(
    widths.sources,
    SOURCE_PANE_MIN_WIDTH,
    SOURCE_PANE_MAX_WIDTH,
  );
  let sessions = clamp(
    widths.sessions,
    SESSION_PANE_MIN_WIDTH,
    SESSION_PANE_MAX_WIDTH,
  );
  let overflow = sources + sessions - paneWidthBudget(viewportWidth);
  if (overflow > 0) {
    const sessionReduction = Math.min(
      overflow,
      sessions - SESSION_PANE_MIN_WIDTH,
    );
    sessions -= sessionReduction;
    overflow -= sessionReduction;
  }
  if (overflow > 0) {
    sources -= Math.min(overflow, sources - SOURCE_PANE_MIN_WIDTH);
  }
  return { sources, sessions };
}

function storedPaneWidth(key: string, fallback: number) {
  try {
    const stored = Number(window.localStorage.getItem(key));
    return Number.isFinite(stored) && stored > 0 ? stored : fallback;
  } catch {
    return fallback;
  }
}

function initialPaneWidths() {
  const compact = window.innerWidth <= COMPACT_LAYOUT_BREAKPOINT;
  return fitPaneWidths(
    {
      sources: storedPaneWidth(
        SOURCE_PANE_WIDTH_KEY,
        compact
          ? COMPACT_SOURCE_PANE_DEFAULT_WIDTH
          : SOURCE_PANE_DEFAULT_WIDTH,
      ),
      sessions: storedPaneWidth(
        SESSION_PANE_WIDTH_KEY,
        compact
          ? COMPACT_SESSION_PANE_DEFAULT_WIDTH
          : SESSION_PANE_DEFAULT_WIDTH,
      ),
    },
    window.innerWidth,
  );
}

function PaneResizeHandle({
  label,
  value,
  minimum,
  maximum,
  defaultValue,
  onChange,
  onResizingChange,
}: {
  label: string;
  value: number;
  minimum: number;
  maximum: number;
  defaultValue: number;
  onChange: (value: number) => void;
  onResizingChange: (resizing: boolean) => void;
}) {
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
  } | null>(null);

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    onResizingChange(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | undefined;
    if (event.key === "ArrowLeft") next = value - PANE_RESIZE_STEP;
    if (event.key === "ArrowRight") next = value + PANE_RESIZE_STEP;
    if (event.key === "Home") next = minimum;
    if (event.key === "End") next = maximum;
    if (next === undefined) return;
    event.preventDefault();
    onChange(next);
  };

  return (
    <div
      className="pane-resize-handle"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      aria-valuenow={Math.round(value)}
      aria-valuetext={`${Math.round(value)} pixels`}
      title={`${label} (double-click to reset)`}
      onDoubleClick={() => onChange(defaultValue)}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        drag.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startValue: value,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
        onResizingChange(true);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        onChange(current.startValue + event.clientX - current.startX);
      }}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    />
  );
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

function initialInspectorOpen() {
  try {
    return window.localStorage.getItem(INSPECTOR_KEY) === "true";
  } catch {
    return false;
  }
}

function welcomeAlreadySeen() {
  try {
    return window.localStorage.getItem(WELCOME_KEY) === "1";
  } catch {
    return true;
  }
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

function formatDuration(milliseconds: number | undefined) {
  // Sub-second durations are noise in a stat strip, not information.
  if (milliseconds === undefined || milliseconds < 1000) return undefined;
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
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
    return "Empty session";
  }
  return trajectory.title || trajectory.id;
}

function Spinner({ size = 15 }: { size?: number }) {
  return <RefreshCw className="spin" size={size} aria-hidden="true" />;
}

function DotSeparated({ children }: { children: ReactNode[] }) {
  const items = children.filter(
    (child) => child !== null && child !== undefined && child !== false,
  );
  return (
    <>
      {items.map((child, index) => (
        <span className="dot-separated-item" key={index}>
          {child}
        </span>
      ))}
    </>
  );
}

export default function App() {
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [source, setSource] = useState<TrajectorySource>("claude-code");
  const [selectedIds, setSelectedIds] = useState<
    Partial<Record<TrajectorySource, string>>
  >({});
  const [syncing, setSyncing] = useState<Set<TrajectorySource>>(new Set());
  const [globalSync, setGlobalSync] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [sourcesVisible, setSourcesVisible] = useState(true);
  const [sessionsVisible, setSessionsVisible] = useState(true);
  const [paneWidths, setPaneWidths] = useState<PaneWidths>(initialPaneWidths);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [resizingPane, setResizingPane] = useState(false);
  const [showUnusedAgents, setShowUnusedAgents] = useState(false);
  const [showEmpties, setShowEmpties] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(initialInspectorOpen);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [welcomeVisible, setWelcomeVisible] = useState(false);
  const [smartLists, setSmartLists] = useState<SmartList[]>(loadSmartLists);
  const [smartListCounts, setSmartListCounts] = useState<
    Record<string, number>
  >({});
  const [trajectoryScrollElement, setTrajectoryScrollElement] =
    useState<HTMLDivElement | null>(null);
  const [trajectoryFindOpen, setTrajectoryFindOpen] = useState(false);
  const [originalTrajectoryAvailable, setOriginalTrajectoryAvailable] =
    useState(false);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");
  const [rowCopied, setRowCopied] = useState<string | null>(null);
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
  const rowCopyTimer = useRef<number | undefined>(undefined);
  const skipNextSessionAutoScroll = useRef(false);
  const sessionSearchRef = useRef<HTMLInputElement>(null);

  const resizeSourcePane = useCallback((width: number) => {
    setPaneWidths((current) => {
      const maximum = Math.max(
        SOURCE_PANE_MIN_WIDTH,
        Math.min(
          SOURCE_PANE_MAX_WIDTH,
          paneWidthBudget(window.innerWidth) - current.sessions,
        ),
      );
      const sources = clamp(width, SOURCE_PANE_MIN_WIDTH, maximum);
      return sources === current.sources ? current : { ...current, sources };
    });
  }, []);

  const resizeSessionPane = useCallback((width: number) => {
    setPaneWidths((current) => {
      const maximum = Math.max(
        SESSION_PANE_MIN_WIDTH,
        Math.min(
          SESSION_PANE_MAX_WIDTH,
          paneWidthBudget(window.innerWidth) - current.sources,
        ),
      );
      const sessions = clamp(width, SESSION_PANE_MIN_WIDTH, maximum);
      return sessions === current.sessions ? current : { ...current, sessions };
    });
  }, []);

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
      setSyncProgress({ done: 0, total: SOURCES.length });
      try {
        for (const item of SOURCES) {
          await syncOne(item.id, limit, true);
          setSyncProgress((current) =>
            current ? { ...current, done: current.done + 1 } : current,
          );
        }
      } finally {
        globalSyncRef.current = false;
        setGlobalSync(false);
        setSyncProgress(null);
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
          if (
            state.firstLaunch &&
            !hasCachedTrajectories &&
            !welcomeAlreadySeen()
          ) {
            setWelcomeVisible(true);
          }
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
  const parsedQuery = useMemo(() => parseSessionQuery(query), [query]);
  const normalizedText = parsedQuery.text.toLowerCase();
  const queryActive = query.trim().length > 0;
  const matching = useMemo(() => {
    let list = trajectories;
    if (hasStructuredFilters(parsedQuery)) {
      list = list.filter((trajectory) =>
        matchesStructuredFilters(trajectory, parsedQuery),
      );
    }
    if (normalizedText) {
      if (
        searchResult?.source !== source ||
        searchResult.query !== normalizedText
      ) {
        return [];
      }
      list = list.filter((trajectory) => searchResult.ids.has(trajectory.id));
    }
    return list;
  }, [normalizedText, parsedQuery, searchResult, source, trajectories]);
  const filtered = useMemo(
    () =>
      showEmpties
        ? matching
        : matching.filter((trajectory) => !isEmptyTrajectory(trajectory)),
    [matching, showEmpties],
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
    estimateSize: () => 55,
    getItemKey: sessionItemKey,
    getScrollElement: getSessionScrollElement,
    overscan: 8,
  });

  useEffect(() => {
    if (!normalizedText) {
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
        .searchTrajectories(source, normalizedText)
        .then((ids) => {
          if (!active) return;
          setSearchResult({
            source,
            query: normalizedText,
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
  }, [normalizedText, source, sourceLibrary?.syncedAt]);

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
          setTrajectoryError(
            "This session is no longer in the local library.",
          );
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

  const pendingQueryRef = useRef<string | null>(null);
  useEffect(() => {
    setQuery(pendingQueryRef.current ?? "");
    pendingQueryRef.current = null;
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
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      } else if (key === "i") {
        event.preventDefault();
        setInspectorOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(INSPECTOR_KEY, String(inspectorOpen));
    } catch {
      // The preference remains app-wide for this run when storage is unavailable.
    }
  }, [inspectorOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // The appearance remains app-wide for this run when storage is unavailable.
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SOURCE_PANE_WIDTH_KEY,
        String(Math.round(paneWidths.sources)),
      );
      window.localStorage.setItem(
        SESSION_PANE_WIDTH_KEY,
        String(Math.round(paneWidths.sessions)),
      );
    } catch {
      // Storage can be unavailable in privacy-restricted webviews.
    }
  }, [paneWidths]);

  useEffect(() => {
    const handleResize = () => {
      const nextViewportWidth = window.innerWidth;
      setViewportWidth(nextViewportWidth);
      setPaneWidths((current) => {
        const next = fitPaneWidths(current, nextViewportWidth);
        return next.sources === current.sources &&
          next.sessions === current.sessions
          ? current
          : next;
      });
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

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
      if (rowCopyTimer.current !== undefined) {
        window.clearTimeout(rowCopyTimer.current);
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
  }, [normalizedText, searchResult, selectedSummary?.id, source]);

  // Smart-list counts: structural filters resolve against cached summaries;
  // free text goes through the same full-text index the list search uses.
  useEffect(() => {
    let active = true;
    if (!library || smartLists.length === 0) {
      setSmartListCounts({});
      return () => {
        active = false;
      };
    }
    void Promise.all(
      smartLists.map(async (list) => {
        const summaries = library.sources[list.source]?.trajectories ?? [];
        const parsed = parseSessionQuery(list.query);
        let candidates = summaries.filter(
          (summary) =>
            !isEmptyTrajectory(summary) &&
            matchesStructuredFilters(summary, parsed),
        );
        const text = parsed.text.toLowerCase();
        if (text) {
          try {
            const ids = new Set(
              await backend.searchTrajectories(list.source, text),
            );
            candidates = candidates.filter((summary) => ids.has(summary.id));
          } catch {
            // Keep the structural count when the index is unavailable.
          }
        }
        return [list.id, candidates.length] as const;
      }),
    ).then((entries) => {
      if (active) setSmartListCounts(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [library, smartLists]);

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

  const focusSessionRow = (index: number) => {
    const row = sessionListRef.current?.querySelector<HTMLButtonElement>(
      `.session-row[data-session-index="${index}"]`,
    );
    if (!row) return false;
    row.focus({ preventScroll: true });
    return true;
  };

  const handleSessionRowKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.key !== "ArrowUp" && event.key !== "ArrowDown")
    ) {
      return;
    }
    event.preventDefault();
    const direction = event.key === "ArrowUp" ? -1 : 1;
    const nextIndex = clamp(index + direction, 0, filtered.length - 1);
    const nextTrajectory = filtered[nextIndex];
    if (!nextTrajectory || nextIndex === index) return;
    sessionVirtualizer.scrollToIndex(nextIndex, { align: "auto" });
    selectTrajectory(nextTrajectory);
    if (!focusSessionRow(nextIndex)) {
      window.requestAnimationFrame(() => focusSessionRow(nextIndex));
    }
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

  const copyRowTrajectory = async (trajectory: TrajectorySummary) => {
    try {
      const stored = await backend.loadTrajectory(source, trajectory.id);
      if (!stored || !navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(
        JSON.stringify(stored.records, null, 2),
      );
      setRowCopied(trajectory.id);
      if (rowCopyTimer.current !== undefined) {
        window.clearTimeout(rowCopyTimer.current);
      }
      rowCopyTimer.current = window.setTimeout(() => setRowCopied(null), 1400);
    } catch {
      // Row-level copy is a convenience; failures stay quiet.
    }
  };

  const revealSelected = () => {
    if (!selectedSummary?.path) return;
    void revealItemInDir(selectedSummary.path).catch(() => {
      // Reveal is best-effort; the path stays visible in the Inspector.
    });
  };
  const canReveal = RUNNING_IN_TAURI && Boolean(selectedSummary?.path);

  const dismissWelcome = () => {
    try {
      window.localStorage.setItem(WELCOME_KEY, "1");
    } catch {
      // The welcome stays dismissed for this run when storage is unavailable.
    }
    setWelcomeVisible(false);
  };

  const currentSearchSaved = smartLists.some(
    (list) => list.source === source && list.query === query.trim(),
  );
  const saveCurrentSearch = () => {
    const trimmed = query.trim();
    if (!trimmed || currentSearchSaved) return;
    const next = [
      ...smartLists,
      {
        id: newSmartListId(),
        name: trimmed,
        source,
        query: trimmed,
      },
    ];
    setSmartLists(next);
    saveSmartLists(next);
  };
  const removeSmartList = (id: string) => {
    const next = smartLists.filter((list) => list.id !== id);
    setSmartLists(next);
    saveSmartLists(next);
  };
  const openSmartList = (list: SmartList) => {
    if (list.source === source) {
      setQuery(list.query);
    } else {
      // Applied by the source-change effect that otherwise clears the query.
      pendingQueryRef.current = list.query;
      setSource(list.source);
    }
    setSessionsVisible(true);
  };
  const activeSmartList = smartLists.find(
    (list) => list.source === source && list.query === query.trim() && query.trim(),
  );

  const paletteSessions = useMemo<PaletteSession[]>(() => {
    if (!library) return [];
    return SOURCES.flatMap((item) => {
      const summaries = library.sources[item.id]?.trajectories ?? [];
      return summaries
        .filter((summary) => !isEmptyTrajectory(summary))
        .map((summary) => ({
          source: item.id,
          id: summary.id,
          title: trajectoryTitle(summary),
          project: projectName(summary),
          model: cleanModelName(summary.model),
          dateLabel: formatSessionDate(summary.updatedAt),
          updatedAt: summary.updatedAt,
        }));
    }).sort((left, right) =>
      (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""),
    );
  }, [library]);

  const paletteActions: PaletteAction[] = (() => {
    const actions: PaletteAction[] = [
      {
        id: "new-window",
        label: "New Window",
        hint: "⌘N",
        run: () => void backend.openMainWindow(),
      },
      {
        id: "refresh-source",
        label: `Refresh ${sourceInfo.label}`,
        run: () => void syncOne(source),
      },
      {
        id: "refresh-all",
        label: "Refresh every agent",
        run: () => void syncAll(),
      },
      {
        id: "toggle-theme",
        label: `Switch to the ${theme === "dark" ? "light" : "dark"} appearance`,
        run: () => setTheme((value) => (value === "dark" ? "light" : "dark")),
      },
      {
        id: "toggle-inspector",
        label: inspectorOpen ? "Hide the Inspector" : "Show the Inspector",
        hint: "⌘I",
        run: () => setInspectorOpen((value) => !value),
      },
      {
        id: "toggle-empties",
        label: showEmpties ? "Hide empty sessions" : "Show empty sessions",
        run: () => setShowEmpties((value) => !value),
      },
    ];
    if (selectedTrajectory) {
      actions.push({
        id: "copy-json",
        label: "Copy session as JSON",
        run: () => void copyTrajectory(),
      });
    }
    if (canReveal) {
      actions.push({
        id: "reveal",
        label: "Reveal session in Finder",
        run: revealSelected,
      });
    }
    return actions;
  })();

  const stats = selectedTrajectory
    ? trajectoryStats(selectedTrajectory.records)
    : undefined;
  const selectedModel = cleanModelName(
    selectedSummary?.model ?? undefined,
  );
  const selectedProject = selectedSummary
    ? projectName(selectedSummary)
    : undefined;

  const copyLabel =
    copyStatus === "copied"
      ? "Copied session JSON"
      : copyStatus === "error"
        ? "Couldn't copy session JSON"
        : "Copy session as JSON";

  const syncingLabels = SOURCES.filter((item) => syncing.has(item.id)).map(
    (item) => item.label,
  );

  const showingWelcome = welcomeVisible && !fatalError;
  const appClass = [
    "app-shell",
    `theme-${theme}`,
    sourcesVisible ? "" : "sources-collapsed",
    sessionsVisible ? "" : "sessions-collapsed",
    resizingPane ? "is-resizing-panes" : "",
    showingWelcome ? "showing-welcome" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const paneStyle = {
    "--source-pane-width": `${paneWidths.sources}px`,
    "--session-pane-width": `${paneWidths.sessions}px`,
  } as CSSProperties;
  const compactLayout = viewportWidth <= COMPACT_LAYOUT_BREAKPOINT;
  const sourcePaneMaximum = Math.max(
    SOURCE_PANE_MIN_WIDTH,
    Math.min(
      SOURCE_PANE_MAX_WIDTH,
      paneWidthBudget(viewportWidth) - paneWidths.sessions,
    ),
  );
  const sessionPaneMaximum = Math.max(
    SESSION_PANE_MIN_WIDTH,
    Math.min(
      SESSION_PANE_MAX_WIDTH,
      paneWidthBudget(viewportWidth) - paneWidths.sources,
    ),
  );

  return (
    <div className={appClass} style={paneStyle}>
      <header className="titlebar" data-tauri-drag-region>
        <div className="titlebar-left" data-tauri-drag-region>
          <div
            className="traffic-light-space"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <button
            className={`icon-button trajectories-button ${
              showingWelcome ? "toggled" : ""
            }`}
            aria-label={
              showingWelcome
                ? "Return to the trajectories library"
                : "Open Trajectories welcome"
            }
            aria-pressed={showingWelcome}
            title={
              showingWelcome
                ? "Return to the library"
                : "Open Trajectories welcome"
            }
            onClick={() =>
              showingWelcome ? dismissWelcome() : setWelcomeVisible(true)
            }
          >
            <LineSquiggle size={17} />
          </button>
          <button
            className="icon-button"
            aria-label={sourcesVisible ? "Hide sources" : "Show sources"}
            title={sourcesVisible ? "Hide sources" : "Show sources"}
            onClick={() => setSourcesVisible((value) => !value)}
          >
            {sourcesVisible ? (
              <PanelRightClose size={16} />
            ) : (
              <PanelRightOpen size={16} />
            )}
          </button>
          <button
            className={`icon-button ${sessionsVisible ? "toggled" : ""}`}
            aria-label={sessionsVisible ? "Hide sessions" : "Show sessions"}
            title={sessionsVisible ? "Hide sessions" : "Show sessions"}
            onClick={() => setSessionsVisible((value) => !value)}
          >
            {sessionsVisible ? (
              <PanelLeftClose size={16} />
            ) : (
              <PanelLeftOpen size={16} />
            )}
          </button>
        </div>
        <div className="titlebar-center" data-tauri-drag-region />
        <div className="titlebar-right">
          <button
            className={`icon-button ${inspectorOpen ? "toggled" : ""}`}
            aria-label={inspectorOpen ? "Hide the Inspector" : "Show the Inspector"}
            title={`${inspectorOpen ? "Hide" : "Show"} the Inspector (⌘I)`}
            onClick={() => setInspectorOpen((value) => !value)}
          >
            <Info size={15} />
          </button>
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
        {syncing.size > 0 || globalSync ? (
          <>
            <div
              className={`sync-progress${
                globalSync && syncProgress ? "" : " is-indeterminate"
              }`}
              title={
                syncingLabels.length
                  ? `Importing ${syncingLabels.join(", ")}…`
                  : "Importing sessions…"
              }
              aria-hidden="true"
            >
              <i
                style={
                  globalSync && syncProgress
                    ? {
                        width: `${Math.max(
                          4,
                          (syncProgress.done / syncProgress.total) * 100,
                        )}%`,
                      }
                    : undefined
                }
              />
            </div>
            <span className="visually-hidden" role="status">
              Importing sessions
              {syncingLabels.length ? ` from ${syncingLabels.join(", ")}` : ""}…
            </span>
          </>
        ) : null}
      </header>

      <main className="three-pane">
        <nav className="source-sidebar" aria-label="Coding agents">
          <div className="sidebar-scroll">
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
                const active = item.id === source && !activeSmartList;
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
                      onClick={() => {
                        setQuery("");
                        selectSource(item.id);
                      }}
                    >
                      <span className="source-mark" data-source={item.id}>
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
                          {current.trajectories.length.toLocaleString()}
                          {current.complete ||
                          (item.id === "deepagents" &&
                            current.trajectories.length === 0)
                            ? ""
                            : "+"}
                        </span>
                      ) : null}
                    </button>
                  </div>
                );
              })}
            </div>
            {smartLists.length ? (
              <>
                <div className="sidebar-section-label">Smart Lists</div>
                <div className="source-tabs smart-lists">
                  {smartLists.map((list) => {
                    const active =
                      list.source === source && list.query === query.trim();
                    const count = smartListCounts[list.id];
                    return (
                      <div
                        key={list.id}
                        className={`source-tab smart-list ${
                          active ? "selected" : ""
                        }`}
                      >
                        <button
                          className="source-select"
                          title={`${
                            sourceDefinition(list.source).label
                          } · ${list.query}`}
                          onClick={() => openSmartList(list)}
                        >
                          <span className="smart-list-mark">
                            <Star size={12} />
                          </span>
                          <span className="source-name">{list.name}</span>
                          <span className="source-count">
                            {count !== undefined
                              ? count.toLocaleString()
                              : ""}
                          </span>
                        </button>
                        <button
                          className="smart-list-remove"
                          aria-label={`Delete smart list ${list.name}`}
                          title="Delete smart list"
                          onClick={() => removeSmartList(list.id)}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}
          </div>
          <div className="source-options">
            <label>
              <input
                type="checkbox"
                checked={showEmpties}
                onChange={(event) => setShowEmpties(event.target.checked)}
              />
              <span className="source-option-checkbox" aria-hidden="true" />
              <span className="source-option-label">Show empty sessions</span>
            </label>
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
          <PaneResizeHandle
            label="Resize agents pane"
            value={paneWidths.sources}
            minimum={SOURCE_PANE_MIN_WIDTH}
            maximum={sourcePaneMaximum}
            defaultValue={
              compactLayout
                ? COMPACT_SOURCE_PANE_DEFAULT_WIDTH
                : SOURCE_PANE_DEFAULT_WIDTH
            }
            onChange={resizeSourcePane}
            onResizingChange={setResizingPane}
          />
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
                    {syncing.has(source)
                      ? "Still importing…"
                      : `Updated ${formatSessionDate(sourceLibrary.syncedAt)}`}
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
                    ? `Search ${sourceLibrary.trajectories.length.toLocaleString()}${
                        sourceLibrary.complete ? "" : " cached"
                      } ${
                        sourceLibrary.trajectories.length === 1
                          ? "session"
                          : "sessions"
                      }`
                    : "Search sessions"
                }
                aria-label="Search sessions"
                title="Search sessions (⌘⇧F) — try model: or project:"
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
            {queryActive && !searchPending && !searchError ? (
              <div className="filter-status">
                <span>
                  {filtered.length.toLocaleString()} of{" "}
                  {trajectories.length.toLocaleString()} session
                  {trajectories.length === 1 ? "" : "s"}
                </span>
                {!currentSearchSaved ? (
                  <button
                    type="button"
                    className="filter-save"
                    title="Keep this search in the sidebar"
                    onClick={saveCurrentSearch}
                  >
                    <Star size={11} />
                    Save search
                  </button>
                ) : (
                  <span className="filter-saved">Saved</span>
                )}
              </div>
            ) : null}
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
                <strong>Couldn't open the local library</strong>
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
                <span>Reading the latest sessions from {sourceInfo.label}.</span>
              </div>
            ) : searchPending ? (
              <div className="pane-empty">
                <Spinner size={18} />
                <strong>Searching sessions…</strong>
              </div>
            ) : searchError ? (
              <div className="pane-empty" role="alert">
                <strong>Couldn't search sessions</strong>
                <span>{searchError}</span>
              </div>
            ) : filtered.length ? (
              <>
                <div
                  className="session-virtual-list"
                  role="presentation"
                  style={{ height: sessionVirtualizer.getTotalSize() }}
                >
                  {sessionVirtualizer.getVirtualItems().map((virtualRow) => {
                    const trajectory = filtered[virtualRow.index];
                    if (!trajectory) return null;
                    const active = trajectory.id === selectedSummary?.id;
                    const empty = isEmptyTrajectory(trajectory);
                    const model = cleanModelName(trajectory.model);
                    const project = projectName(trajectory);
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
                          data-session-index={virtualRow.index}
                          aria-current={active ? "true" : undefined}
                          onClick={() => selectTrajectory(trajectory)}
                          onKeyDown={(event) =>
                            handleSessionRowKeyDown(event, virtualRow.index)
                          }
                        >
                          <span className="session-row-title">
                            {trajectoryTitle(trajectory)}
                          </span>
                          <span className="session-row-meta">
                            <span className="session-row-facts">
                              <DotSeparated>
                                {[
                                  project,
                                  model,
                                  trajectory.syncError && !empty
                                    ? "Couldn't read"
                                    : null,
                                ]}
                              </DotSeparated>
                            </span>
                            <time dateTime={trajectory.updatedAt}>
                              {formatSessionDate(trajectory.updatedAt)}
                            </time>
                          </span>
                        </button>
                        {!empty ? (
                          <button
                            type="button"
                            className={`row-copy${
                              rowCopied === trajectory.id ? " is-copied" : ""
                            }`}
                            aria-label={`Copy ${trajectoryTitle(
                              trajectory,
                            )} as JSON`}
                            title="Copy session as JSON"
                            onClick={(event) => {
                              event.stopPropagation();
                              void copyRowTrajectory(trajectory);
                            }}
                          >
                            {rowCopied === trajectory.id ? (
                              <Check size={12} />
                            ) : (
                              <Copy size={12} />
                            )}
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="pane-empty">
                {queryActive ? <Search size={20} /> : <SourceIcon source={source} size={22} />}
                <strong>
                  {queryActive ? "No matching sessions" : `No ${sourceInfo.label} sessions`}
                </strong>
                <span>
                  {queryActive
                    ? "Try a title, path, model, message, or tool name — or model: and project: filters."
                    : `Sessions from ${sourceInfo.label} will appear here.`}
                </span>
              </div>
            )}
          </div>
          <PaneResizeHandle
            label="Resize sessions pane"
            value={paneWidths.sessions}
            minimum={SESSION_PANE_MIN_WIDTH}
            maximum={sessionPaneMaximum}
            defaultValue={
              compactLayout
                ? COMPACT_SESSION_PANE_DEFAULT_WIDTH
                : SESSION_PANE_DEFAULT_WIDTH
            }
            onChange={resizeSessionPane}
            onResizingChange={setResizingPane}
          />
        </section>

        <section className="content-pane" aria-label="Session">
          {fatalError ? (
            <div className="content-empty" role="alert">
              <strong>Couldn't open the local library</strong>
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
              <div className="content-main">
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
                      <p className="content-stats">
                        <DotSeparated>
                          {stats
                            ? [
                                selectedProject,
                                selectedModel ? (
                                  <span title={selectedSummary.model}>
                                    {selectedModel}
                                  </span>
                                ) : null,
                                `${stats.messages} message${
                                  stats.messages === 1 ? "" : "s"
                                }`,
                                stats.startedAt ? (
                                  <time dateTime={stats.startedAt}>
                                    Started {formatSessionDate(stats.startedAt)}
                                  </time>
                                ) : null,
                                <time dateTime={selectedSummary.updatedAt}>
                                  Last updated{" "}
                                  {formatSessionDate(selectedSummary.updatedAt)}
                                </time>,
                                formatDuration(stats.durationMs),
                              ]
                            : [
                                sourceInfo.label,
                                <time dateTime={selectedSummary.updatedAt}>
                                  Last updated{" "}
                                  {formatSessionDate(selectedSummary.updatedAt)}
                                </time>,
                              ]}
                        </DotSeparated>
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
                      ? "Session JSON copied"
                      : copyStatus === "error"
                        ? "Couldn't copy session JSON"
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
                      <strong>Couldn't load this session</strong>
                      <span>{trajectoryError}</span>
                    </div>
                  ) : selectedTrajectory ? (
                    <TrajectoryRenderer
                      key={`${source}:${selectedTrajectory.id}`}
                      trajectory={selectedTrajectory}
                      assistantLabel={sourceInfo.label}
                      chrome="minimal"
                      onOpenUrl={RUNNING_IN_TAURI ? openUrl : undefined}
                      scrollElement={
                        showingWelcome || trajectoryFindOpen
                          ? undefined
                          : trajectoryScrollElement
                      }
                    />
                  ) : (
                    <div className="content-empty">
                      <Spinner size={18} />
                      <strong>Loading session…</strong>
                    </div>
                  )}
                </div>
              </div>
              {inspectorOpen ? (
                <Inspector
                  summary={selectedSummary}
                  trajectory={selectedTrajectory}
                  sourceLabel={sourceInfo.label}
                  canReveal={canReveal}
                  onReveal={revealSelected}
                  originalTrajectoryAvailable={originalTrajectoryAvailable}
                  loadOriginalTrajectory={
                    originalTrajectoryAvailable && selectedTrajectory
                      ? () =>
                          backend.loadOriginalTrajectory(
                            selectedTrajectory.source,
                            selectedTrajectory.id,
                          )
                      : undefined
                  }
                  onClose={() => setInspectorOpen(false)}
                />
              ) : null}
            </>
          ) : (
            <div className="content-empty">
              <span className="empty-glyph" aria-hidden="true">
                <LineSquiggle size={34} strokeWidth={1.5} />
              </span>
              <strong>Select a session</strong>
              <span>
                What you asked, what the agent did, and what came back will
                appear here.
              </span>
            </div>
          )}
        </section>
      </main>
      {showingWelcome ? (
        <Welcome library={library} syncing={syncing} onDone={dismissWelcome} />
      ) : null}
      <CommandPalette
        open={paletteOpen}
        sessions={paletteSessions}
        actions={paletteActions}
        makeSearchAction={(text) => ({
          id: "search-current",
          label: `Search ${sourceInfo.label} for “${text}”`,
          hint: "⏎",
          run: () => {
            setSessionsVisible(true);
            setQuery(text);
            window.requestAnimationFrame(() => {
              sessionSearchRef.current?.focus();
            });
          },
        })}
        onOpenSession={(session) => {
          // An active search filter could hide the chosen session, which
          // would silently select the first visible row instead.
          if (session.source === source) {
            setQuery("");
          } else {
            setSource(session.source);
          }
          setSessionsVisible(true);
          setSelectedIds((current) => ({
            ...current,
            [session.source]: session.id,
          }));
        }}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
