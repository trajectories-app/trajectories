import {
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Ellipsis,
  EyeOff,
  Info,
  LineSquiggle,
  List,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Star,
  Sun,
  Workflow,
  X,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { getCurrentWindow } from "@tauri-apps/api/window";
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
import { SessionSpine } from "./SessionSpine";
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
  agentCallTargets,
  agentTypeLabel,
  workflowCallId,
} from "./lib/agentLinks";
import {
  HIDDEN_PROJECTS_KEY,
  isHiddenTrajectory,
  loadHiddenProjects,
  normalizeProjectPath,
  projectPathLabel,
  saveHiddenProjects,
} from "./lib/hiddenProjects";
import {
  agentGroupKey,
  arrangeSessionTree,
  type SessionTreeEntry,
} from "./lib/sessionTree";
import {
  loadSmartLists,
  newSmartListId,
  saveSmartLists,
  type SmartList,
} from "./lib/smartLists";
import { SOURCES, sourceDefinition } from "./lib/sources";
import { SourceIcon } from "./lib/sourceIcons";
import {
  STARRED_TRAJECTORIES_KEY,
  loadStarredTrajectories,
  saveStarredTrajectories,
  trajectoryRefKey,
  type StarredTrajectoryRef,
} from "./lib/starredTrajectories";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySummary,
  TrajectorySource,
} from "./types";

type Theme = "dark" | "light";
type CopyStatus = "idle" | "copied" | "error";
type SourceView = TrajectorySource | "all" | "starred";
type ViewMode = "source" | "all" | "starred";
const THEME_KEY = "trajectories.theme";
const INSPECTOR_KEY = "trajectories.inspector";
const WELCOME_KEY = "trajectories.welcomed";
const SESSION_PANE_WIDTH_KEY = "trajectories.session-pane-width";
const SESSION_PANE_MIN_WIDTH = 240;
const SESSION_PANE_MAX_WIDTH = 480;
const SESSION_PANE_DEFAULT_WIDTH = 324;
const COMPACT_SESSION_PANE_DEFAULT_WIDTH = 290;
const COMPACT_LAYOUT_BREAKPOINT = 980;
const CONTENT_PANE_MIN_WIDTH = 380;
const COMPACT_CONTENT_PANE_MIN_WIDTH = 340;
const PANE_RESIZE_STEP = 12;
const SESSION_ROW_HEIGHT = 53;
const DAY_HEADER_HEIGHT = 31;
const WORKFLOW_HEADER_HEIGHT = 25;
// Diary grouping: a separator per day for the last week, then one per month.
const DAY_GROUP_WINDOW_DAYS = 7;
// The floating "Back to top" pill stays out of the way until the reader is
// genuinely deep in the session list.
const SESSION_LIST_TOP_THRESHOLD = 320;
// Bare arrow keys act as app shortcuts only while the keystroke isn't
// already meaningful to the focused control (the renderer applies the same
// exemptions to its Left/Right turn stepping).
const ARROW_SHORTCUT_EXEMPT_TARGETS = [
  "a[href]",
  "button",
  "input",
  "select",
  "summary",
  "textarea",
  "[contenteditable='true']",
  "[role='combobox']",
  "[role='menuitem']",
  "[role='option']",
  "[role='separator']",
  "[role='slider']",
  "[role='tab']",
  "[role='textbox']",
].join(",");

type SessionListRow =
  | { kind: "header"; id: string; label: string; count: number }
  | { kind: "workflow"; id: string; runId: string; count: number }
  | { kind: "session"; entry: SessionTreeEntry; filteredIndex: number };

function diaryGroupFor(updatedAt: string | undefined): {
  id: string;
  label: string;
} {
  const stamp = updatedAt ? new Date(updatedAt) : undefined;
  if (!stamp || Number.isNaN(stamp.valueOf())) {
    return { id: "undated", label: "Undated" };
  }
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(stamp.getFullYear(), stamp.getMonth(), stamp.getDate());
  const daysAgo = Math.round(
    (today.valueOf() - day.valueOf()) / 86_400_000,
  );
  if (daysAgo <= 1) {
    // Future-dated records (clock skew) read as today rather than a
    // group of their own.
    return {
      id: `d:${(daysAgo <= 0 ? today : day).valueOf()}`,
      label: daysAgo <= 0 ? "Today" : "Yesterday",
    };
  }
  if (daysAgo < DAY_GROUP_WINDOW_DAYS) {
    return {
      id: `d:${day.valueOf()}`,
      label: new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
      }).format(day),
    };
  }
  return {
    id: `m:${day.getFullYear()}-${day.getMonth()}`,
    label: new Intl.DateTimeFormat(undefined, {
      month: "long",
      ...(day.getFullYear() !== now.getFullYear()
        ? { year: "numeric" as const }
        : {}),
    }).format(day),
  };
}
const ALL_SOURCE = {
  id: "all",
  label: "All",
  shortLabel: "All",
  description: "Sessions from every coding agent",
  accent: "#8fa9a0",
} as const;
const STARRED_SOURCE = {
  id: "starred",
  label: "Starred",
  shortLabel: "Starred",
  description: "Sessions starred in Trajectories",
  accent: "#d6b85f",
} as const;
const RUNNING_IN_TAURI = "__TAURI_INTERNALS__" in window;
// The chrome plane turns to real macOS vibrancy (an NSVisualEffectView the
// window config puts behind the webview); everywhere else the solid
// surfaces stand in, so the browser dev server and tests are unaffected.
const MACOS_VIBRANCY =
  RUNNING_IN_TAURI && /mac/i.test(navigator.platform ?? "");
// The first launch normalizes a small recent slice per source before the
// full pass so the library is browsable within seconds instead of after a
// complete index of every local store.
const FIRST_LAUNCH_PREVIEW_LIMIT = 60;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function fitSessionPaneWidth(width: number, viewportWidth: number) {
  const contentWidth =
    viewportWidth <= COMPACT_LAYOUT_BREAKPOINT
      ? COMPACT_CONTENT_PANE_MIN_WIDTH
      : CONTENT_PANE_MIN_WIDTH;
  const budget = Math.max(
    SESSION_PANE_MIN_WIDTH,
    viewportWidth - contentWidth,
  );
  return clamp(
    width,
    SESSION_PANE_MIN_WIDTH,
    Math.max(SESSION_PANE_MIN_WIDTH, Math.min(SESSION_PANE_MAX_WIDTH, budget)),
  );
}

function storedPaneWidth(key: string, fallback: number) {
  try {
    const stored = Number(window.localStorage.getItem(key));
    return Number.isFinite(stored) && stored > 0 ? stored : fallback;
  } catch {
    return fallback;
  }
}

function initialSessionPaneWidth() {
  const compact = window.innerWidth <= COMPACT_LAYOUT_BREAKPOINT;
  return fitSessionPaneWidth(
    storedPaneWidth(
      SESSION_PANE_WIDTH_KEY,
      compact
        ? COMPACT_SESSION_PANE_DEFAULT_WIDTH
        : SESSION_PANE_DEFAULT_WIDTH,
    ),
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
  const [sessionsVisible, setSessionsVisible] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>("source");
  const showingAll = viewMode === "all";
  const showingStarred = viewMode === "starred";
  const showingAggregate = viewMode !== "source";
  const [selectedAllKey, setSelectedAllKey] = useState<string>();
  const [selectedStarredKey, setSelectedStarredKey] = useState<string>();
  const [starred, setStarred] = useState<StarredTrajectoryRef[]>(
    loadStarredTrajectories,
  );
  const [sessionPaneWidth, setSessionPaneWidth] = useState(
    initialSessionPaneWidth,
  );
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [resizingPane, setResizingPane] = useState(false);
  const [showUnusedAgents, setShowUnusedAgents] = useState(false);
  const [showEmpties, setShowEmpties] = useState(false);
  const [hiddenProjects, setHiddenProjects] = useState<string[]>(
    loadHiddenProjects,
  );
  const [showHiddenProjects, setShowHiddenProjects] = useState(false);
  const [libraryMenuOpen, setLibraryMenuOpen] = useState(false);
  const libraryMenuRef = useRef<HTMLDivElement>(null);
  const [inspectorOpen, setInspectorOpen] = useState(initialInspectorOpen);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [welcomeVisible, setWelcomeVisible] = useState(false);
  const [smartLists, setSmartLists] = useState<SmartList[]>(loadSmartLists);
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
    view: SourceView;
    query: string;
    keys: Set<string>;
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
  const pendingStarToggle = useRef<
    { key: string; behavior: ScrollBehavior } | undefined
  >(undefined);
  const sessionSearchRef = useRef<HTMLInputElement>(null);
  const [listScrolledDown, setListScrolledDown] = useState(false);
  const [expandedAgentGroups, setExpandedAgentGroups] = useState<Set<string>>(
    () => new Set(),
  );
  // Returning from an agent lands on the exact call that spawned it: the
  // renderer scrolls to and highlights this tool call once the parent loads.
  // Workflow agents carry their run id instead — the launching call is only
  // identifiable from the loaded parent transcript.
  const [pendingSpawnFocus, setPendingSpawnFocus] = useState<{
    key: string;
    toolCallId?: string;
    workflowRunId?: string;
  } | null>(null);

  useEffect(() => {
    const syncSharedState = (event: StorageEvent) => {
      if (
        event.key === STARRED_TRAJECTORIES_KEY ||
        event.key === null
      ) {
        setStarred(loadStarredTrajectories());
      }
      if (event.key === HIDDEN_PROJECTS_KEY || event.key === null) {
        setHiddenProjects(loadHiddenProjects());
      }
    };
    window.addEventListener("storage", syncSharedState);
    return () => window.removeEventListener("storage", syncSharedState);
  }, []);

  const resizeSessionPane = useCallback((width: number) => {
    setSessionPaneWidth((current) => {
      const next = fitSessionPaneWidth(width, window.innerWidth);
      return next === current ? current : next;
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

  const starredKeys = useMemo(
    () => new Set(starred.map(trajectoryRefKey)),
    [starred],
  );
  // Sessions from hidden projects (and everything beneath those
  // directories) stay out of every list until temporarily revealed.
  const projectVisible = useCallback(
    (trajectory: TrajectorySummary) =>
      showHiddenProjects ||
      hiddenProjects.length === 0 ||
      !isHiddenTrajectory(trajectory, hiddenProjects),
    [hiddenProjects, showHiddenProjects],
  );
  const allTrajectories = useMemo(() => {
    if (!library) return [];
    return SOURCES.flatMap(
      (item) => library.sources[item.id]?.trajectories ?? [],
    ).sort((left, right) =>
      (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""),
    );
  }, [library]);
  const starredTrajectories = useMemo(
    () =>
      allTrajectories.filter(
        (trajectory) =>
          starredKeys.has(trajectoryRefKey(trajectory)) &&
          projectVisible(trajectory),
      ),
    [allTrajectories, projectVisible, starredKeys],
  );
  const visibleSources = useMemo(
    () =>
      SOURCES.filter((item) => {
        if (showUnusedAgents) return true;
        return (
          (library?.sources[item.id]?.trajectories ?? []).filter(
            projectVisible,
          ).length > 0
        );
      }),
    [library, projectVisible, showUnusedAgents],
  );
  const viewKey: SourceView = showingAll
    ? "all"
    : showingStarred
      ? "starred"
      : source;
  const visibleSourceViews = useMemo<SourceView[]>(
    () => [
      "all",
      ...(starredTrajectories.length ? (["starred"] as const) : []),
      ...visibleSources.map((item) => item.id),
    ],
    [starredTrajectories.length, visibleSources],
  );
  const sourceLibrary = library?.sources[source];
  const trajectories = showingAll
    ? allTrajectories
    : showingStarred
      ? starredTrajectories
      : (sourceLibrary?.trajectories ?? []);
  const parsedQuery = useMemo(() => parseSessionQuery(query), [query]);
  const normalizedText = parsedQuery.text.toLowerCase();
  const queryActive = query.trim().length > 0;
  const matching = useMemo(() => {
    let list = trajectories.filter(projectVisible);
    if (hasStructuredFilters(parsedQuery)) {
      list = list.filter((trajectory) =>
        matchesStructuredFilters(trajectory, parsedQuery),
      );
    }
    if (normalizedText) {
      if (
        searchResult?.view !== viewKey ||
        searchResult.query !== normalizedText
      ) {
        return [];
      }
      list = list.filter((trajectory) =>
        searchResult.keys.has(trajectoryRefKey(trajectory)),
      );
    }
    return list;
  }, [
    normalizedText,
    parsedQuery,
    projectVisible,
    searchResult,
    trajectories,
    viewKey,
  ]);
  // Nesting turns off while searching or in the starred view so no match or
  // starred session can hide inside a collapsed agent group.
  const nestingActive = !showingStarred && !queryActive;
  const arrangedInput = useMemo(() => {
    const visible = showingStarred || showEmpties
      ? matching
      : matching.filter((trajectory) => !isEmptyTrajectory(trajectory));
    return [...visible].sort(
      (left, right) =>
        Number(starredKeys.has(trajectoryRefKey(right))) -
        Number(starredKeys.has(trajectoryRefKey(left))),
    );
  }, [matching, showingStarred, showEmpties, starredKeys]);
  const selectedKey = showingAll
    ? selectedAllKey
    : showingStarred
      ? selectedStarredKey
      : selectedIds[source];
  const selectedResolved = useMemo(
    () =>
      arrangedInput.find((trajectory) =>
        showingAggregate
          ? trajectoryRefKey(trajectory) === selectedKey
          : trajectory.id === selectedKey,
      ),
    [arrangedInput, selectedKey, showingAggregate],
  );
  const arrangedByKey = useMemo(
    () =>
      new Map(
        arrangedInput.map((trajectory) => [
          trajectoryRefKey(trajectory),
          trajectory,
        ]),
      ),
    [arrangedInput],
  );
  // The chain of collapse-groups above an agent: its spawner, the spawner's
  // spawner, and so on up to the top-level session (cycle-guarded).
  const ancestorGroupKeys = useCallback(
    (trajectory: TrajectorySummary) => {
      const keys: string[] = [];
      const seen = new Set([trajectoryRefKey(trajectory)]);
      let current: TrajectorySummary | undefined = trajectory;
      while (current?.agent) {
        const groupKey = agentGroupKey(current);
        if (groupKey === undefined || seen.has(groupKey)) break;
        keys.push(groupKey);
        seen.add(groupKey);
        current = arrangedByKey.get(groupKey);
      }
      return keys;
    },
    [arrangedByKey],
  );
  // Selecting an agent implies seeing it: every group above it reads as
  // expanded for as long as the selection stays inside, without touching
  // the stored set.
  const effectiveExpandedGroups = useMemo(() => {
    const selectedGroups =
      nestingActive && selectedResolved
        ? ancestorGroupKeys(selectedResolved)
        : [];
    if (selectedGroups.every((group) => expandedAgentGroups.has(group))) {
      return expandedAgentGroups;
    }
    const next = new Set(expandedAgentGroups);
    for (const group of selectedGroups) next.add(group);
    return next;
  }, [
    ancestorGroupKeys,
    expandedAgentGroups,
    nestingActive,
    selectedResolved,
  ]);
  const sessionTree = useMemo(
    () =>
      arrangeSessionTree(arrangedInput, {
        nest: nestingActive,
        starredKeys,
        expandedGroups: effectiveExpandedGroups,
      }),
    [arrangedInput, effectiveExpandedGroups, nestingActive, starredKeys],
  );
  const displayEntries = useMemo(
    () => sessionTree.filter((entry) => entry.visible),
    [sessionTree],
  );
  const filtered = useMemo(
    () => displayEntries.map((entry) => entry.trajectory),
    [displayEntries],
  );
  const selectedSummary = selectedResolved ?? filtered[0];
  const sourceInfo = showingAll
    ? ALL_SOURCE
    : showingStarred
      ? STARRED_SOURCE
      : sourceDefinition(source);
  const selectedSourceInfo = selectedSummary
    ? sourceDefinition(selectedSummary.source)
    : sourceDefinition(source);
  const selectedSourceLibrary = selectedSummary
    ? library?.sources[selectedSummary.source]
    : undefined;
  const sessionListRef = useRef<HTMLDivElement>(null);
  // The diary list: sessions interleaved with their date separators, and
  // pinned starred sessions opening the list under their own header. The
  // virtualizer sees one flat run of header and session rows.
  const { listRows, sessionRowIndexes } = useMemo(() => {
    const rows: SessionListRow[] = [];
    const rowIndexes: number[] = [];
    let openGroupId: string | undefined;
    let openHeader: Extract<SessionListRow, { kind: "header" }> | undefined;
    let openRunId: string | undefined;
    displayEntries.forEach((entry, filteredIndex) => {
      // Nested agents follow their parent's group and stay out of its count.
      if (entry.depth === 0) {
        openRunId = undefined;
        const trajectory = entry.trajectory;
        const pinned =
          !showingStarred && starredKeys.has(trajectoryRefKey(trajectory));
        const group = pinned
          ? { id: "starred", label: "Starred" }
          : diaryGroupFor(trajectory.updatedAt);
        if (group.id !== openGroupId) {
          openGroupId = group.id;
          openHeader = {
            kind: "header",
            id: group.id,
            label: group.label,
            count: 0,
          };
          rows.push(openHeader);
        }
        if (openHeader) openHeader.count += 1;
      } else if (entry.workflowRunId !== openRunId) {
        // A run label opens each contiguous stretch of one workflow's
        // agents inside the parent's group.
        openRunId = entry.workflowRunId;
        if (openRunId !== undefined) {
          let count = 0;
          for (
            let index = filteredIndex;
            displayEntries[index] !== undefined &&
            displayEntries[index].depth !== 0 &&
            displayEntries[index].groupKey === entry.groupKey &&
            displayEntries[index].workflowRunId === openRunId;
            index += 1
          ) {
            count += 1;
          }
          rows.push({
            kind: "workflow",
            id: `${entry.groupKey}:${openRunId}:${rows.length}`,
            runId: openRunId,
            count,
          });
        }
      }
      rowIndexes[filteredIndex] = rows.length;
      rows.push({ kind: "session", entry, filteredIndex });
    });
    return { listRows: rows, sessionRowIndexes: rowIndexes };
  }, [displayEntries, showingStarred, starredKeys]);
  // Jump targets land with their date separator visible above them.
  const rowIndexWithHeader = (filteredIndex: number) => {
    const rowIndex = sessionRowIndexes[filteredIndex] ?? 0;
    return listRows[rowIndex - 1]?.kind === "header" ? rowIndex - 1 : rowIndex;
  };
  const sessionItemKey = useCallback(
    (index: number) => {
      const row = listRows[index];
      if (!row) return `${viewKey}:${index}`;
      if (row.kind === "header") return `${viewKey}:header:${row.id}`;
      if (row.kind === "workflow") return `${viewKey}:workflow:${row.id}`;
      return `${viewKey}:${trajectoryRefKey(row.entry.trajectory)}`;
    },
    [listRows, viewKey],
  );
  const getSessionScrollElement = useCallback(
    () => sessionListRef.current,
    [],
  );
  const sessionVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: listRows.length,
    enabled: sessionsVisible,
    estimateSize: (index) =>
      listRows[index]?.kind === "header"
        ? DAY_HEADER_HEIGHT
        : listRows[index]?.kind === "workflow"
          ? WORKFLOW_HEADER_HEIGHT
          : SESSION_ROW_HEIGHT,
    getItemKey: sessionItemKey,
    getScrollElement: getSessionScrollElement,
    overscan: 8,
  });

  useEffect(() => {
    const list = sessionListRef.current;
    if (!list) return;
    const measure = () => {
      setListScrolledDown(list.scrollTop > SESSION_LIST_TOP_THRESHOLD);
    };
    measure();
    list.addEventListener("scroll", measure, { passive: true });
    return () => list.removeEventListener("scroll", measure);
  }, []);

  const scrollSessionListToTop = () => {
    sessionListRef.current?.scrollTo({
      top: 0,
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  };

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
      const searchedSources = showingAll
        ? SOURCES.map((item) => item.id)
        : showingStarred
          ? [...new Set(starredTrajectories.map((item) => item.source))]
          : [source];
      void Promise.all(
        searchedSources.map(async (searchedSource) => ({
          source: searchedSource,
          ids: await backend.searchTrajectories(
            searchedSource,
            normalizedText,
          ),
        })),
      )
        .then((results) => {
          if (!active) return;
          setSearchResult({
            view: viewKey,
            query: normalizedText,
            keys: new Set(
              results.flatMap((result) =>
                result.ids.map((id) =>
                  trajectoryRefKey({ source: result.source, id }),
                ),
              ),
            ),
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
  }, [
    allTrajectories,
    normalizedText,
    showingAll,
    showingStarred,
    source,
    sourceLibrary?.syncedAt,
    starredTrajectories,
    viewKey,
  ]);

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
    const summarySource = selectedSummary.source;
    setSelectedTrajectory((current) =>
      current &&
      current.id === summaryId &&
      current.source === summarySource
        ? current
        : null,
    );
    void backend
      .loadTrajectory(summarySource, summaryId)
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
  }, [
    selectedSourceLibrary?.syncedAt,
    selectedSummary?.id,
    selectedSummary?.source,
  ]);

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
  }, [viewKey]);

  useEffect(() => {
    if (showingStarred) {
      if (starredTrajectories.length) return;
      setViewMode("source");
      return;
    }
    if (showingAll) return;
    if (visibleSources.some((item) => item.id === source)) return;
    const firstVisible = visibleSources[0];
    if (firstVisible) {
      setSource(firstVisible.id);
      setSessionsVisible(true);
    } else {
      setViewMode("all");
    }
  }, [
    showingAll,
    showingStarred,
    source,
    starredTrajectories.length,
    visibleSources,
  ]);

  useEffect(() => {
    const cycleSource = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        !event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        visibleSourceViews.length < 2
      ) {
        return;
      }
      const currentIndex = visibleSourceViews.indexOf(viewKey);
      if (currentIndex < 0) return;
      event.preventDefault();
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex =
        (currentIndex + direction + visibleSourceViews.length) %
        visibleSourceViews.length;
      const nextView = visibleSourceViews[nextIndex];
      if (nextView) {
        if (nextView === "all" || nextView === "starred") {
          setViewMode(nextView);
        } else {
          setViewMode("source");
          setSource(nextView);
        }
        setSessionsVisible(true);
      }
    };
    window.addEventListener("keydown", cycleSource);
    return () => window.removeEventListener("keydown", cycleSource);
  }, [viewKey, visibleSourceViews]);

  useEffect(() => {
    if (!libraryMenuOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        libraryMenuRef.current?.contains(event.target)
      ) {
        return;
      }
      setLibraryMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLibraryMenuOpen(false);
    };
    window.addEventListener("pointerdown", closeOnOutsidePress);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePress);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [libraryMenuOpen]);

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
    if (!RUNNING_IN_TAURI) return;
    // Vibrancy materials follow the window appearance, not the CSS theme;
    // keep them in step so the glass stays dark while the app is dark.
    void getCurrentWindow()
      .setTheme(theme)
      .catch(() => {
        // Older runtimes without set_theme keep the system appearance.
      });
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SESSION_PANE_WIDTH_KEY,
        String(Math.round(sessionPaneWidth)),
      );
    } catch {
      // Storage can be unavailable in privacy-restricted webviews.
    }
  }, [sessionPaneWidth]);

  useEffect(() => {
    const handleResize = () => {
      const nextViewportWidth = window.innerWidth;
      setViewportWidth(nextViewportWidth);
      setSessionPaneWidth((current) => {
        const next = fitSessionPaneWidth(current, nextViewportWidth);
        return next === current ? current : next;
      });
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    trajectoryScrollElement?.scrollTo({ top: 0 });
  }, [
    selectedTrajectory?.id,
    selectedTrajectory?.source,
    trajectoryScrollElement,
  ]);

  useEffect(() => {
    setTrajectoryFindOpen(false);
  }, [selectedSummary?.id, selectedSummary?.source, viewKey]);

  useEffect(() => {
    copySequence.current += 1;
    if (copyResetTimer.current !== undefined) {
      window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = undefined;
    }
    setCopyStatus("idle");
  }, [selectedSummary?.id, selectedSummary?.source, viewKey]);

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
  }, [viewKey]);

  useEffect(() => {
    const pendingToggle = pendingStarToggle.current;
    if (pendingToggle !== undefined) {
      pendingStarToggle.current = undefined;
      const toggledIndex = filtered.findIndex(
        (trajectory) => trajectoryRefKey(trajectory) === pendingToggle.key,
      );
      if (toggledIndex < 0) return;

      const toggledRowIndex = sessionRowIndexes[toggledIndex] ?? 0;
      const scrollElement = sessionListRef.current;
      const toggledItem =
        scrollElement?.querySelector<HTMLElement>(
          `.session-virtual-item[data-index="${toggledRowIndex}"]`,
        ) ?? null;
      if (scrollElement && toggledItem) {
        const viewport = scrollElement.getBoundingClientRect();
        const item = toggledItem.getBoundingClientRect();
        if (item.top >= viewport.top && item.bottom <= viewport.bottom) return;
      }

      sessionVirtualizer.scrollToIndex(toggledRowIndex, {
        align: "auto",
        behavior: pendingToggle.behavior,
      });
      return;
    }
    if (skipNextSessionAutoScroll.current) {
      skipNextSessionAutoScroll.current = false;
      return;
    }
    const selectedIndex = filtered.findIndex(
      (trajectory) =>
        selectedSummary &&
        trajectoryRefKey(trajectory) === trajectoryRefKey(selectedSummary),
    );
    if (selectedIndex >= 0) {
      sessionVirtualizer.scrollToIndex(rowIndexWithHeader(selectedIndex), {
        align: "start",
      });
    } else {
      sessionListRef.current?.scrollTo({ top: 0 });
    }
  }, [
    filtered,
    normalizedText,
    searchResult,
    selectedSummary?.id,
    selectedSummary?.source,
    viewKey,
  ]);

  const selectSource = (next: TrajectorySource) => {
    setViewMode("source");
    setSource(next);
    setSessionsVisible(true);
  };

  const selectAll = () => {
    setViewMode("all");
    setQuery("");
    setSessionsVisible(true);
  };

  const selectStarred = () => {
    setViewMode("starred");
    setQuery("");
    setSessionsVisible(true);
  };

  const selectTrajectory = useCallback(
    (trajectory: TrajectorySummary) => {
      if (
        !selectedSummary ||
        trajectoryRefKey(trajectory) !== trajectoryRefKey(selectedSummary)
      ) {
        skipNextSessionAutoScroll.current = true;
      }
      if (showingAll) {
        setSelectedAllKey(trajectoryRefKey(trajectory));
      } else if (showingStarred) {
        setSelectedStarredKey(trajectoryRefKey(trajectory));
      } else {
        setSelectedIds((current) => ({
          ...current,
          [trajectory.source]: trajectory.id,
        }));
      }
    },
    [selectedSummary, showingAll, showingStarred],
  );

  const toggleStarred = (trajectory: TrajectorySummary) => {
    const key = trajectoryRefKey(trajectory);
    const removingStar = starredKeys.has(key);
    const selected =
      selectedSummary !== undefined &&
      trajectoryRefKey(selectedSummary) === key;
    if (!removingStar) {
      pendingStarToggle.current = { key, behavior: "smooth" };
    } else if (selected) {
      pendingStarToggle.current = { key, behavior: "auto" };
    } else {
      pendingStarToggle.current = undefined;
      skipNextSessionAutoScroll.current = true;
    }
    setStarred((current) => {
      const next = current.some((item) => trajectoryRefKey(item) === key)
        ? current.filter((item) => trajectoryRefKey(item) !== key)
        : [...current, { source: trajectory.source, id: trajectory.id }];
      saveStarredTrajectories(next);
      return next;
    });
  };

  const toggleAgentGroup = (parentKey: string) => {
    // Re-arranging the list must not scroll away from the toggled row.
    skipNextSessionAutoScroll.current = true;
    const expanded = effectiveExpandedGroups.has(parentKey);
    if (expanded) {
      // Collapsing a group holding the selected agent — at any depth —
      // would strand the selection out of sight; hand it to the collapsed
      // row instead.
      if (
        nestingActive &&
        selectedResolved &&
        ancestorGroupKeys(selectedResolved).includes(parentKey)
      ) {
        const parent = arrangedByKey.get(parentKey);
        if (parent) selectTrajectory(parent);
      }
      setExpandedAgentGroups((current) => {
        if (!current.has(parentKey)) return current;
        const next = new Set(current);
        next.delete(parentKey);
        return next;
      });
    } else {
      setExpandedAgentGroups((current) => new Set(current).add(parentKey));
    }
  };

  // Brings any known session into view and selects it, leaving views or
  // filters that cannot show it. Used by the command palette and by the
  // parent ⇄ agent navigation links.
  const revealSession = useCallback(
    (session: Pick<TrajectorySummary, "source" | "id">) => {
      const key = trajectoryRefKey(session);
      if (showingStarred && !starredKeys.has(key)) {
        setViewMode("source");
        setSource(session.source);
      } else if (!showingAggregate && session.source !== source) {
        setSource(session.source);
      }
      // An active search filter could hide the chosen session, which would
      // silently select the first visible row instead.
      setQuery("");
      setSelectedIds((current) => ({
        ...current,
        [session.source]: session.id,
      }));
      setSelectedAllKey(key);
      if (starredKeys.has(key)) setSelectedStarredKey(key);
      setSessionsVisible(true);
    },
    [showingAggregate, showingStarred, source, starredKeys],
  );

  const hideProject = (cwd: string) => {
    const path = normalizeProjectPath(cwd);
    if (hiddenProjects.includes(path)) return;
    const next = [...hiddenProjects, path];
    setHiddenProjects(next);
    saveHiddenProjects(next);
  };
  const unhideProject = (path: string) => {
    const next = hiddenProjects.filter((entry) => entry !== path);
    setHiddenProjects(next);
    saveHiddenProjects(next);
    // The reveal toggle has nothing left to reveal.
    if (next.length === 0) setShowHiddenProjects(false);
  };

  const selectedAgentChildren = useMemo(() => {
    if (!selectedSummary) return [];
    const key = trajectoryRefKey(selectedSummary);
    return allTrajectories.filter(
      (trajectory) => agentGroupKey(trajectory) === key,
    );
  }, [allTrajectories, selectedSummary]);
  // Every call site that references an agent links to it: the spawning Task
  // call and any follow-up SendMessage calls addressed to the agent's id.
  const selectedAgentCallTargets = useMemo(
    () =>
      agentCallTargets(selectedTrajectory?.records, selectedAgentChildren),
    [selectedAgentChildren, selectedTrajectory],
  );
  const selectedAgentLaunches = useMemo(() => {
    const launches: Record<string, { label: string }> = {};
    for (const [toolCallId, { label }] of selectedAgentCallTargets) {
      launches[toolCallId] = { label };
    }
    return launches;
  }, [selectedAgentCallTargets]);
  const openAgentLaunch = useCallback(
    (toolCallId: string) => {
      const child = selectedAgentCallTargets.get(toolCallId);
      if (child) revealSession(child.target);
    },
    [revealSession, selectedAgentCallTargets],
  );

  const selectedParentSummary = useMemo(() => {
    const agent = selectedSummary?.agent;
    if (!agent) return undefined;
    return allTrajectories.find(
      (trajectory) =>
        trajectory.source === selectedSummary.source &&
        trajectory.id === agent.parentId,
    );
  }, [allTrajectories, selectedSummary]);
  const returnToParent = () => {
    if (!selectedParentSummary) return;
    const agent = selectedSummary?.agent;
    if (agent?.toolUseId || agent?.workflowRunId) {
      setPendingSpawnFocus({
        key: trajectoryRefKey(selectedParentSummary),
        toolCallId: agent.toolUseId,
        workflowRunId: agent.workflowRunId,
      });
    }
    revealSession(selectedParentSummary);
  };

  useEffect(() => {
    if (
      pendingSpawnFocus &&
      (!selectedSummary ||
        trajectoryRefKey(selectedSummary) !== pendingSpawnFocus.key)
    ) {
      setPendingSpawnFocus(null);
    }
  }, [pendingSpawnFocus, selectedSummary]);
  const spawnFocusToolCallId = useMemo(() => {
    if (!pendingSpawnFocus || !selectedTrajectory) return undefined;
    if (pendingSpawnFocus.key !== trajectoryRefKey(selectedTrajectory)) {
      return undefined;
    }
    if (pendingSpawnFocus.toolCallId) return pendingSpawnFocus.toolCallId;
    return pendingSpawnFocus.workflowRunId !== undefined
      ? workflowCallId(
          selectedTrajectory.records,
          pendingSpawnFocus.workflowRunId,
        )
      : undefined;
  }, [pendingSpawnFocus, selectedTrajectory]);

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
    sessionVirtualizer.scrollToIndex(sessionRowIndexes[nextIndex] ?? 0, {
      align: "auto",
    });
    selectTrajectory(nextTrajectory);
    if (!focusSessionRow(nextIndex)) {
      window.requestAnimationFrame(() => focusSessionRow(nextIndex));
    }
  };

  // The way bare Left/Right step through a transcript's messages, bare
  // Up/Down step the selection through the session list from anywhere —
  // no need to put focus on a row first.
  useEffect(() => {
    const step = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
        event.defaultPrevented ||
        welcomeVisible ||
        paletteOpen ||
        filtered.length === 0 ||
        !selectedSummary
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(ARROW_SHORTCUT_EXEMPT_TARGETS)
      ) {
        return;
      }
      event.preventDefault();
      const currentIndex = filtered.findIndex(
        (trajectory) =>
          trajectoryRefKey(trajectory) === trajectoryRefKey(selectedSummary),
      );
      const direction = event.key === "ArrowUp" ? -1 : 1;
      const nextIndex = clamp(
        currentIndex + direction,
        0,
        filtered.length - 1,
      );
      const nextTrajectory = filtered[nextIndex];
      if (!nextTrajectory || nextIndex === currentIndex) return;
      sessionVirtualizer.scrollToIndex(sessionRowIndexes[nextIndex] ?? 0, {
        align: "auto",
      });
      selectTrajectory(nextTrajectory);
    };
    window.addEventListener("keydown", step);
    return () => window.removeEventListener("keydown", step);
  }, [
    filtered,
    paletteOpen,
    selectTrajectory,
    selectedSummary,
    sessionRowIndexes,
    sessionVirtualizer,
    welcomeVisible,
  ]);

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

  const currentSearchSaved =
    !showingAggregate &&
    smartLists.some(
      (list) => list.source === source && list.query === query.trim(),
    );
  const saveCurrentSearch = () => {
    const trimmed = query.trim();
    if (showingAggregate || !trimmed || currentSearchSaved) return;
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
    setViewMode("source");
    if (!showingAggregate && list.source === source) {
      setQuery(list.query);
    } else {
      // Applied by the source-change effect that otherwise clears the query.
      pendingQueryRef.current = list.query;
      setSource(list.source);
    }
    setSessionsVisible(true);
  };
  const activeSmartList = showingAggregate
    ? undefined
    : smartLists.find(
        (list) =>
          list.source === source &&
          list.query === query.trim() &&
          query.trim(),
      );

  const paletteSessions = useMemo<PaletteSession[]>(() => {
    if (!library) return [];
    return SOURCES.flatMap((item) => {
      const summaries = library.sources[item.id]?.trajectories ?? [];
      return summaries
        .filter(
          (summary) => !isEmptyTrajectory(summary) && projectVisible(summary),
        )
        .map((summary) => ({
          source: item.id,
          id: summary.id,
          title: trajectoryTitle(summary),
          project: projectName(summary),
          model: cleanModelName(summary.model),
          dateLabel: formatSessionDate(summary.updatedAt),
          updatedAt: summary.updatedAt,
        }));
    }).sort((left, right) => {
      const starOrder =
        Number(starredKeys.has(trajectoryRefKey(right))) -
        Number(starredKeys.has(trajectoryRefKey(left)));
      return (
        starOrder ||
        (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "")
      );
    });
  }, [library, projectVisible, starredKeys]);

  const paletteActions: PaletteAction[] = (() => {
    const actions: PaletteAction[] = [
      {
        id: "new-window",
        label: "New Window",
        hint: "⌘N",
        run: () => void backend.openMainWindow(),
      },
    ];
    if (!showingAggregate) {
      actions.push({
        id: "refresh-source",
        label: `Refresh ${sourceInfo.label}`,
        run: () => void syncOne(source),
      });
    }
    actions.push(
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
      {
        id: "toggle-unused-agents",
        label: showUnusedAgents ? "Hide unused agents" : "Show unused agents",
        run: () => setShowUnusedAgents((value) => !value),
      },
    );
    if (
      selectedSummary?.cwd &&
      !isHiddenTrajectory(selectedSummary, hiddenProjects)
    ) {
      const cwd = selectedSummary.cwd;
      actions.push({
        id: "hide-project",
        label: `Hide project ${projectName(selectedSummary)}`,
        run: () => hideProject(cwd),
      });
    }
    if (selectedTrajectory) {
      actions.push({
        id: "copy-json",
        label: "Copy session as JSON",
        run: () => void copyTrajectory(),
      });
    }
    if (selectedSummary?.path) {
      const path = selectedSummary.path;
      actions.push({
        id: "copy-path",
        label: "Copy transcript file path",
        run: () => {
          void navigator.clipboard?.writeText(path).catch(() => {
            // The path stays visible in the Inspector when copying fails.
          });
        },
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
    MACOS_VIBRANCY ? "vibrancy" : "",
    sessionsVisible ? "" : "sessions-collapsed",
    resizingPane ? "is-resizing-panes" : "",
    showingWelcome ? "showing-welcome" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const paneStyle = {
    "--session-pane-width": `${sessionPaneWidth}px`,
  } as CSSProperties;
  const compactLayout = viewportWidth <= COMPACT_LAYOUT_BREAKPOINT;
  const sessionPaneMaximum = fitSessionPaneWidth(
    SESSION_PANE_MAX_WIDTH,
    viewportWidth,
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
        <div className="titlebar-right" data-tauri-drag-region>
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

      <main className="two-pane">
        <section className="session-pane" aria-label={`${sourceInfo.label} sessions`}>
          <div className="pane-heading session-heading">
            <div className="heading-title-row">
              <h1>{sourceInfo.label}</h1>
              <div className="heading-actions">
                <div className="library-menu" ref={libraryMenuRef}>
                  {libraryMenuOpen ? (
                    <div
                      className="library-menu-pop"
                      role="group"
                      aria-label="Library options"
                    >
                      <button
                        type="button"
                        className="library-menu-action"
                        disabled={globalSync || syncing.size > 0}
                        onClick={() => {
                          setLibraryMenuOpen(false);
                          void syncAll();
                        }}
                      >
                        <RefreshCw size={12} />
                        Refresh all agents
                      </button>
                      <div
                        className="library-menu-separator"
                        role="presentation"
                      />
                      <label>
                        <input
                          type="checkbox"
                          checked={showEmpties}
                          onChange={(event) =>
                            setShowEmpties(event.target.checked)
                          }
                        />
                        <span
                          className="source-option-checkbox"
                          aria-hidden="true"
                        />
                        <span className="source-option-label">
                          Show empty sessions
                        </span>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={showUnusedAgents}
                          onChange={(event) =>
                            setShowUnusedAgents(event.target.checked)
                          }
                        />
                        <span
                          className="source-option-checkbox"
                          aria-hidden="true"
                        />
                        <span className="source-option-label">
                          Show unused agents
                        </span>
                      </label>
                      {selectedSummary?.cwd &&
                      !isHiddenTrajectory(selectedSummary, hiddenProjects) ? (
                        <>
                          <div
                            className="library-menu-separator"
                            role="presentation"
                          />
                          <button
                            type="button"
                            className="library-menu-action"
                            title={`Hide every session under ${selectedSummary.cwd}`}
                            onClick={() => {
                              setLibraryMenuOpen(false);
                              hideProject(selectedSummary.cwd!);
                            }}
                          >
                            <EyeOff size={12} />
                            Hide project {selectedProject}
                          </button>
                        </>
                      ) : null}
                      {hiddenProjects.length ? (
                        <>
                          <div
                            className="library-menu-separator"
                            role="presentation"
                          />
                          <label>
                            <input
                              type="checkbox"
                              checked={showHiddenProjects}
                              onChange={(event) =>
                                setShowHiddenProjects(event.target.checked)
                              }
                            />
                            <span
                              className="source-option-checkbox"
                              aria-hidden="true"
                            />
                            <span className="source-option-label">
                              Show hidden projects
                            </span>
                          </label>
                          <div
                            className="hidden-project-list"
                            role="group"
                            aria-label="Hidden projects"
                          >
                            {hiddenProjects.map((path) => (
                              <div
                                key={path}
                                className="hidden-project-row"
                                title={path}
                              >
                                <span className="hidden-project-name">
                                  {projectPathLabel(path)}
                                </span>
                                <button
                                  type="button"
                                  className="hidden-project-remove"
                                  aria-label={`Unhide project ${projectPathLabel(path)}`}
                                  title="Unhide project"
                                  onClick={() => unhideProject(path)}
                                >
                                  <X size={10} />
                                </button>
                              </div>
                            ))}
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    className={`header-action header-icon-action${
                      libraryMenuOpen ? " toggled" : ""
                    }`}
                    aria-label="Library options"
                    aria-haspopup="true"
                    aria-expanded={libraryMenuOpen}
                    title="Library options"
                    onClick={() => setLibraryMenuOpen((value) => !value)}
                  >
                    <Ellipsis size={13} />
                  </button>
                </div>
                {!showingStarred ? (
                  <button
                    type="button"
                    className="header-action header-icon-action"
                    aria-label={`Refresh ${sourceInfo.label} sessions`}
                    title={
                      !showingAll && sourceLibrary?.syncedAt
                        ? `Refresh ${sourceInfo.label} sessions — updated ${new Date(
                            sourceLibrary.syncedAt,
                          ).toLocaleString()}`
                        : `Refresh ${sourceInfo.label} sessions`
                    }
                    disabled={
                      globalSync ||
                      (showingAll ? syncing.size > 0 : syncing.has(source))
                    }
                    onClick={() =>
                      void (showingAll ? syncAll() : syncOne(source))
                    }
                  >
                    <RefreshCw size={13} />
                  </button>
                ) : null}
              </div>
            </div>
            <nav className="session-chips" aria-label="Libraries">
              <button
                type="button"
                className={`session-chip${showingAll ? " selected" : ""}`}
                aria-current={showingAll ? "page" : undefined}
                onClick={selectAll}
              >
                All
              </button>
              {starredTrajectories.length ? (
                <button
                  type="button"
                  className={`session-chip${
                    showingStarred ? " selected" : ""
                  }`}
                  aria-current={showingStarred ? "page" : undefined}
                  onClick={selectStarred}
                >
                  <Star size={10} aria-hidden="true" />
                  Starred
                </button>
              ) : null}
              {visibleSources.map((item) => {
                // Agent sessions ride along with their parents; the chip
                // counts the visible sessions a person actually started.
                const conversationCount = (
                  library?.sources[item.id]?.trajectories ?? []
                ).filter(
                  (trajectory) =>
                    !trajectory.agent && projectVisible(trajectory),
                ).length;
                const active =
                  !showingAggregate &&
                  item.id === source &&
                  !activeSmartList;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`session-chip${active ? " selected" : ""}`}
                    style={
                      { "--source-accent": item.accent } as CSSProperties
                    }
                    aria-current={active ? "page" : undefined}
                    title={item.description}
                    onClick={() => {
                      setQuery("");
                      selectSource(item.id);
                    }}
                  >
                    <i className="chip-dot" aria-hidden="true" />
                    {item.label}
                    <span className="session-chip-count" aria-hidden="true">
                      {conversationCount.toLocaleString()}
                    </span>
                  </button>
                );
              })}
              {smartLists.map((list) => {
                const active =
                  !showingAggregate &&
                  list.source === source &&
                  list.query === query.trim();
                return (
                  <span key={list.id} className="smart-chip-wrap">
                    <button
                      type="button"
                      className={`session-chip${active ? " selected" : ""}`}
                      aria-current={active ? "page" : undefined}
                      title={`${
                        sourceDefinition(list.source).label
                      } · ${list.query}`}
                      onClick={() => openSmartList(list)}
                    >
                      <Star size={10} aria-hidden="true" />
                      {list.name}
                    </button>
                    <button
                      type="button"
                      className="chip-remove"
                      aria-label={`Delete smart list ${list.name}`}
                      title="Delete smart list"
                      onClick={() => removeSmartList(list.id)}
                    >
                      <X size={10} />
                    </button>
                  </span>
                );
              })}
            </nav>
            <SessionSpine
              sessions={filtered}
              starredKeys={starredKeys}
              onJump={(index) =>
                sessionVirtualizer.scrollToIndex(rowIndexWithHeader(index), {
                  align: "start",
                })
              }
            />
            <label className="search-field">
              <Search size={13} aria-hidden="true" />
              <input
                ref={sessionSearchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={
                  showingAll
                    ? `Search ${allTrajectories.length.toLocaleString()} ${
                        allTrajectories.length === 1 ? "session" : "sessions"
                      }`
                    : showingStarred
                      ? `Search ${starredTrajectories.length.toLocaleString()} starred ${
                          starredTrajectories.length === 1
                            ? "session"
                            : "sessions"
                        }`
                      : sourceLibrary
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
                {!showingAggregate && !currentSearchSaved ? (
                  <button
                    type="button"
                    className="filter-save"
                    title="Keep this search in the sidebar"
                    onClick={saveCurrentSearch}
                  >
                    <Star size={11} />
                    Save search
                  </button>
                ) : !showingAggregate ? (
                  <span className="filter-saved">Saved</span>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="pane-banners">
            {library?.warning ? (
              <div className="cache-warning" role="status">
                {library.warning}
              </div>
            ) : null}

            {!showingAggregate && sourceLibrary?.error ? (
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
              (!showingAggregate && syncing.has(source))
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
            ) : !library ||
              (!showingAggregate && syncing.has(source) && !sourceLibrary) ? (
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
                    const row = listRows[virtualRow.index];
                    if (!row) return null;
                    if (row.kind === "header") {
                      return (
                        <div
                          key={virtualRow.key}
                          className="session-virtual-item"
                          data-index={virtualRow.index}
                          role="presentation"
                          style={{
                            height: virtualRow.size,
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          <div className="session-day-header">
                            <span>{row.label}</span>
                            <span
                              className="session-day-count"
                              aria-hidden="true"
                            >
                              {row.count.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    if (row.kind === "workflow") {
                      return (
                        <div
                          key={virtualRow.key}
                          className="session-virtual-item"
                          data-index={virtualRow.index}
                          role="presentation"
                          style={{
                            height: virtualRow.size,
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          <div
                            className="session-run-header"
                            title={`Workflow run ${row.runId}`}
                          >
                            <Workflow size={10} aria-hidden="true" />
                            <span className="session-run-name">
                              Workflow{" "}
                              <span className="session-run-id">
                                {row.runId.replace(/^wf_/, "")}
                              </span>
                            </span>
                            <span
                              className="session-day-count"
                              aria-hidden="true"
                            >
                              {row.count.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    const entry = row.entry;
                    const trajectory = entry.trajectory;
                    const active =
                      selectedSummary !== undefined &&
                      trajectoryRefKey(trajectory) ===
                        trajectoryRefKey(selectedSummary);
                    const empty = isEmptyTrajectory(trajectory);
                    const trajectoryStarred = starredKeys.has(
                      trajectoryRefKey(trajectory),
                    );
                    const model = cleanModelName(trajectory.model);
                    const project = projectName(trajectory);
                    const rowSourceInfo = sourceDefinition(trajectory.source);
                    const agentToggleLabel = `${
                      entry.expanded ? "Hide" : "Show"
                    } ${entry.agentCount} agent session${
                      entry.agentCount === 1 ? "" : "s"
                    } of ${trajectoryTitle(trajectory)}`;
                    return (
                      <div
                        key={virtualRow.key}
                        className="session-virtual-item"
                        data-index={virtualRow.index}
                        role="listitem"
                        aria-posinset={row.filteredIndex + 1}
                        aria-setsize={filtered.length}
                        style={
                          {
                            height: virtualRow.size,
                            transform: `translateY(${virtualRow.start}px)`,
                            "--agent-depth": entry.depth,
                          } as CSSProperties
                        }
                      >
                        <button
                          className={`session-row ${
                            trajectory.syncError ? "has-sync-error" : ""
                          } ${active ? "selected" : ""}${
                            entry.depth > 0 ? " is-agent" : ""
                          }${entry.agentCount > 0 ? " has-agents" : ""}`}
                          data-session-index={row.filteredIndex}
                          aria-current={active ? "true" : undefined}
                          onClick={() => selectTrajectory(trajectory)}
                          onKeyDown={(event) =>
                            handleSessionRowKeyDown(event, row.filteredIndex)
                          }
                        >
                          <span className="session-row-title">
                            {trajectoryTitle(trajectory)}
                          </span>
                          <span className="session-row-meta">
                            {showingAll ? (
                              <span
                                className="session-row-source-icon"
                                data-source={trajectory.source}
                                title={rowSourceInfo.label}
                                style={
                                  {
                                    "--source-accent": rowSourceInfo.accent,
                                  } as CSSProperties
                                }
                              >
                                <SourceIcon
                                  source={trajectory.source}
                                  size={11}
                                />
                                <span className="visually-hidden">
                                  {rowSourceInfo.label}
                                </span>
                              </span>
                            ) : null}
                            <span className="session-row-facts">
                              <DotSeparated>
                                {[
                                  trajectory.agent ? (
                                    <span className="session-agent-fact">
                                      <Bot size={10} aria-hidden="true" />
                                      {agentTypeLabel(trajectory.agent)}
                                    </span>
                                  ) : null,
                                  showingStarred
                                    ? rowSourceInfo.label
                                    : null,
                                  project,
                                  model,
                                  entry.agentCount > 0
                                    ? `${entry.agentCount} agent${
                                        entry.agentCount === 1 ? "" : "s"
                                      }`
                                    : null,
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
                        {entry.agentCount > 0 ? (
                          <button
                            type="button"
                            className="row-agent-toggle"
                            aria-expanded={entry.expanded}
                            aria-label={agentToggleLabel}
                            title={agentToggleLabel}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleAgentGroup(trajectoryRefKey(trajectory));
                            }}
                          >
                            {entry.expanded ? (
                              <ChevronDown size={12} />
                            ) : (
                              <ChevronRight size={12} />
                            )}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className={`row-star${
                            trajectoryStarred ? " is-starred" : ""
                          }`}
                          aria-label={`${
                            trajectoryStarred ? "Unstar" : "Star"
                          } ${trajectoryTitle(trajectory)}`}
                          aria-pressed={trajectoryStarred}
                          title={
                            trajectoryStarred
                              ? "Remove from Starred"
                              : "Add to Starred"
                          }
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleStarred(trajectory);
                          }}
                        >
                          <Star size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="pane-empty">
                {queryActive ? (
                  <Search size={20} />
                ) : showingStarred ? (
                  <Star size={22} />
                ) : showingAll ? (
                  <List size={22} />
                ) : (
                  <SourceIcon source={source} size={22} />
                )}
                <strong>
                  {queryActive
                    ? "No matching sessions"
                    : `No ${sourceInfo.label} sessions`}
                </strong>
                <span>
                  {queryActive
                    ? "Try a title, path, model, message, or tool name — or model: and project: filters."
                    : showingAll
                      ? "Sessions from every coding agent will appear here."
                      : `Sessions from ${sourceInfo.label} will appear here.`}
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            className={`list-top-button${listScrolledDown ? " is-visible" : ""}`}
            aria-hidden={!listScrolledDown}
            tabIndex={listScrolledDown ? 0 : -1}
            onClick={(event) => {
              // The pill dismisses itself once the list is back at the
              // top; parking focus on it would strand keyboard users.
              event.currentTarget.blur();
              scrollSessionListToTop();
            }}
          >
            <ArrowUp size={12} aria-hidden="true" />
            Back to top
          </button>
          <PaneResizeHandle
            label="Resize sessions pane"
            value={sessionPaneWidth}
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
                        {
                          "--source-accent": selectedSourceInfo.accent,
                        } as CSSProperties
                      }
                    >
                      <SourceIcon source={selectedSummary.source} size={14} />
                    </span>
                    <div>
                      <h2>{trajectoryTitle(selectedSummary)}</h2>
                      <p className="content-stats">
                        <DotSeparated>
                          {stats
                            ? [
                                selectedSummary.agent ? (
                                  <span className="content-agent-fact">
                                    <Bot size={11} aria-hidden="true" />
                                    {agentTypeLabel(selectedSummary.agent)}
                                  </span>
                                ) : null,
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
                                selectedSourceInfo.label,
                                <time dateTime={selectedSummary.updatedAt}>
                                  Last updated{" "}
                                  {formatSessionDate(selectedSummary.updatedAt)}
                                </time>,
                              ]}
                        </DotSeparated>
                      </p>
                    </div>
                  </div>
                  {selectedSummary.agent && selectedParentSummary ? (
                    <button
                      type="button"
                      className="parent-return"
                      title={`Back to ${trajectoryTitle(selectedParentSummary)}${
                        selectedSummary.agent.toolUseId ||
                        selectedSummary.agent.workflowRunId
                          ? ", at the call that launched this agent"
                          : ""
                      }`}
                      onClick={returnToParent}
                    >
                      <CornerUpLeft size={12} aria-hidden="true" />
                      Parent session
                    </button>
                  ) : null}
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
                      ? trajectoryRefKey(selectedSummary)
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
                      key={trajectoryRefKey(selectedTrajectory)}
                      trajectory={selectedTrajectory}
                      assistantLabel={selectedSourceInfo.label}
                      chrome="minimal"
                      onOpenUrl={RUNNING_IN_TAURI ? openUrl : undefined}
                      agentLaunches={
                        Object.keys(selectedAgentLaunches).length
                          ? selectedAgentLaunches
                          : undefined
                      }
                      onOpenAgentLaunch={openAgentLaunch}
                      focusToolCallId={spawnFocusToolCallId}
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
                  sourceLabel={selectedSourceInfo.label}
                  librarySyncedAt={selectedSourceLibrary?.syncedAt}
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
        onOpenSession={revealSession}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
