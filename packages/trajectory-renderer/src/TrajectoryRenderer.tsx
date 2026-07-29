import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  Code2,
  FileText,
  Folder,
  GitBranch,
  Globe,
  HardDrive,
  MessageSquare,
  Pencil,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  buildTrajectoryViewTimeline,
  trajectoryMeta,
  trajectoryStats,
} from "./model";
import {
  clusterDurationMs,
  clusterTitle,
  formatShortDuration,
  toolAction,
  type ToolAction,
  type ToolActionKind,
} from "./summaries";
import { formatMessageTimestamp, formatTimestamp } from "./timestamps";
import { MessageContent } from "./MessageContent";
import { TrajectoryMarkdown } from "./TrajectoryMarkdown";
import type {
  MessageTimelineItem,
  ReasoningTimelineItem,
  RenderableTrajectory,
  ToolGroupTimelineItem,
  ToolTimelineItem,
  TrajectoryViewItem,
} from "./types";

/** A tool call that launched another session the host can navigate to. */
export interface AgentLaunch {
  /** Short human label for the launched session (type or description). */
  label: string;
}

export interface TrajectoryRendererProps {
  trajectory: RenderableTrajectory;
  assistantLabel?: string;
  className?: string;
  /**
   * "full" renders the overview card, diagnostics, and raw disclosures the
   * standalone renderer ships with; "minimal" renders only the conversation
   * so a host application can present metadata elsewhere (for example in an
   * inspector panel).
   */
  chrome?: "full" | "minimal";
  originalTrajectory?: string;
  loadOriginalTrajectory?: () => Promise<string | null>;
  onOpenUrl?: (url: string) => void | Promise<void>;
  metadataCollapsed?: boolean;
  onMetadataCollapsedChange?: (collapsed: boolean) => void;
  scrollElement?: HTMLElement | null;
  /**
   * Tool calls (keyed by tool-call id) that spawned other sessions the host
   * can open. Matching activity rows grow an "Open agent" affordance that
   * calls `onOpenAgentLaunch` with the tool-call id.
   */
  agentLaunches?: Record<string, AgentLaunch>;
  onOpenAgentLaunch?: (toolCallId: string) => void;
  /**
   * Scrolls to and highlights the tool call with this id once the trajectory
   * renders — used to return from an agent's transcript to the exact call
   * that spawned it.
   */
  focusToolCallId?: string;
}

const ACTION_ICONS: Record<ToolActionKind, LucideIcon> = {
  read: FileText,
  write: FileText,
  edit: Pencil,
  run: Terminal,
  search: Search,
  fetch: Globe,
  list: Folder,
  agent: Bot,
  other: Wrench,
};

function formatBytes(bytes: number | undefined) {
  if (bytes === undefined) return undefined;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatDuration(milliseconds: number | undefined) {
  if (milliseconds === undefined) return undefined;
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes < 60) return `${minutes}m ${remainder}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function Disclosure({
  className,
  summary,
  renderBody,
  expanded: controlledExpanded,
  onExpandedChange,
}: {
  className: string;
  summary: ReactNode;
  renderBody: () => ReactNode;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = controlledExpanded ?? localExpanded;
  return (
    <details
      className={className}
      open={expanded}
      onToggle={(event) => {
        const nextExpanded = event.currentTarget.open;
        if (controlledExpanded === undefined) {
          setLocalExpanded(nextExpanded);
        }
        onExpandedChange?.(nextExpanded);
      }}
    >
      <summary>{summary}</summary>
      {expanded ? renderBody() : null}
    </details>
  );
}

function Metadata({
  trajectory,
  collapsed,
  onCollapsedChange,
}: {
  trajectory: RenderableTrajectory;
  collapsed: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}) {
  const meta = trajectoryMeta(trajectory.records);
  const stats = trajectoryStats(trajectory.records);
  const values = [
    meta?.model
      ? { icon: Box, label: "Model", value: meta.model }
      : undefined,
    meta?.cwd ? { icon: Code2, label: "Working directory", value: meta.cwd } : undefined,
    meta?.git_branch
      ? { icon: GitBranch, label: "Git branch", value: meta.git_branch }
      : undefined,
    trajectory.sizeBytes !== undefined
      ? {
          icon: HardDrive,
          label: "Native transcript",
          value: formatBytes(trajectory.sizeBytes)!,
        }
      : undefined,
    stats.startedAt
      ? {
          icon: Clock3,
          label: "Started",
          value: formatTimestamp(stats.startedAt)!,
        }
      : undefined,
    trajectory.updatedAt
      ? {
          icon: Clock3,
          label: "Last modified",
          value: formatTimestamp(trajectory.updatedAt)!,
        }
      : undefined,
    trajectory.path
      ? { icon: HardDrive, label: "Session store", value: trajectory.path }
      : undefined,
    stats.durationMs !== undefined
      ? {
          icon: Clock3,
          label: "Duration",
          value: formatDuration(stats.durationMs)!,
        }
      : undefined,
  ].filter((value) => value !== undefined);
  const canToggle = values.length > 0 && onCollapsedChange !== undefined;
  const statsContent = (
    <>
      <span>
        <MessageSquare size={13} /> {stats.messages} messages
      </span>
      <span>
        <Wrench size={13} /> {stats.toolCalls} tool calls
      </span>
      <span>
        <Sparkles size={13} /> {stats.reasoningSteps} reasoning steps
      </span>
      {stats.startedAt ? (
        <span>
          <Clock3 size={13} /> {formatTimestamp(stats.startedAt)}
        </span>
      ) : null}
      {canToggle ? (
        <span className="trj-overview-chevron" aria-hidden="true">
          {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </span>
      ) : null}
    </>
  );

  return (
    <section className="trj-overview" aria-label="Trajectory metadata">
      {canToggle ? (
        <button
          type="button"
          className="trj-stat-row is-toggle"
          aria-label={
            collapsed ? "Show trajectory metadata" : "Hide trajectory metadata"
          }
          aria-expanded={!collapsed}
          title={collapsed ? "Show metadata" : "Hide metadata"}
          onClick={() => onCollapsedChange(!collapsed)}
        >
          {statsContent}
        </button>
      ) : (
        <div className="trj-stat-row">{statsContent}</div>
      )}
      {values.length && !collapsed ? (
        <dl className="trj-metadata-grid">
          {values.map(({ icon: Icon, label, value }) => (
            <div key={label}>
              <dt>
                <Icon size={12} /> {label}
              </dt>
              <dd title={value}>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

function ClampedPre({
  text,
  className,
  maxLines = 14,
}: {
  text: string;
  className?: string;
  maxLines?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const lines = useMemo(() => text.split("\n"), [text]);
  const clamped = !expanded && lines.length > maxLines + 6;
  const shown = clamped ? lines.slice(0, maxLines).join("\n") : text;
  return (
    <>
      <pre className={className}>{shown}</pre>
      {clamped ? (
        <button
          type="button"
          className="trj-fold"
          onClick={() => setExpanded(true)}
        >
          Show {(lines.length - maxLines).toLocaleString()} more lines
        </button>
      ) : null}
    </>
  );
}

function DiffBlock({ diff }: { diff: NonNullable<ToolAction["diff"]> }) {
  return (
    <div className="trj-diff">
      {diff.removed.map((line, index) => (
        <span key={`del-${index}`} className="trj-diff-line is-del">
          <span aria-hidden="true">−</span>
          {line}
        </span>
      ))}
      {diff.added.map((line, index) => (
        <span key={`add-${index}`} className="trj-diff-line is-add">
          <span aria-hidden="true">+</span>
          {line}
        </span>
      ))}
    </div>
  );
}

function ToolActionRow({
  item,
  expanded,
  onExpandedChange,
  launch,
  onOpenLaunch,
  spawnFocused,
}: {
  item: ToolTimelineItem;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  launch?: AgentLaunch;
  onOpenLaunch?: (toolCallId: string) => void;
  spawnFocused?: boolean;
}) {
  const action = toolAction(item);
  const Icon = ACTION_ICONS[action.kind];
  return (
    <Disclosure
      className={`trj-activity trj-action${item.orphaned ? " is-orphaned" : ""}${
        spawnFocused ? " is-spawn-focus" : ""
      }`}
      summary={
        <>
          <ChevronRight size={13} className="trj-chevron" />
          <Icon size={13} className="trj-action-icon" />
          <span className="trj-activity-title" title={action.detail}>
            {action.label}
          </span>
          {launch && onOpenLaunch ? (
            <button
              type="button"
              className="trj-agent-open"
              title={`Open agent session — ${launch.label}`}
              aria-label={`Open agent session — ${launch.label}`}
              onClick={(event) => {
                // Keep the click from toggling the surrounding disclosure.
                event.preventDefault();
                event.stopPropagation();
                onOpenLaunch(item.id);
              }}
            >
              Open agent
              <ArrowUpRight size={11} aria-hidden="true" />
            </button>
          ) : null}
          <span className="trj-activity-meta">{action.resultMeta}</span>
        </>
      }
      renderBody={() => (
        <div className="trj-action-body">
          {action.diff ? (
            <DiffBlock diff={action.diff} />
          ) : item.args !== undefined ? (
            <div className="trj-payload">
              <span>Input</span>
              <ClampedPre text={serializeValue(item.args)} />
            </div>
          ) : null}
          {item.result !== undefined ? (
            <div className="trj-payload">
              <span>Result</span>
              <ClampedPre text={item.result} />
            </div>
          ) : null}
          <div className="trj-record-time">
            {item.name} · {formatTimestamp(item.timestamp)}
          </div>
        </div>
      )}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    />
  );
}

function ToolCluster({
  item,
  itemKey,
  expandedKeys,
  setExpanded,
  agentLaunches,
  onOpenAgentLaunch,
  focusToolCallId,
}: {
  item: ToolGroupTimelineItem;
  itemKey: string;
  expandedKeys: Set<string>;
  setExpanded: (key: string, expanded: boolean) => void;
  agentLaunches?: Record<string, AgentLaunch>;
  onOpenAgentLaunch?: (toolCallId: string) => void;
  focusToolCallId?: string;
}) {
  if (item.tools.length === 1) {
    const only = item.tools[0];
    const rowKey = `${itemKey}:${only.key}`;
    return (
      <ToolActionRow
        item={only}
        expanded={expandedKeys.has(rowKey)}
        onExpandedChange={(next) => setExpanded(rowKey, next)}
        launch={agentLaunches?.[only.id]}
        onOpenLaunch={onOpenAgentLaunch}
        spawnFocused={focusToolCallId === only.id}
      />
    );
  }
  const expanded = expandedKeys.has(itemKey);
  const duration = formatShortDuration(clusterDurationMs(item.tools));
  return (
    <Disclosure
      className="trj-activity trj-cluster"
      summary={
        <>
          <ChevronRight size={13} className="trj-chevron" />
          <Wrench size={13} className="trj-action-icon" />
          <span className="trj-activity-title">{clusterTitle(item.tools)}</span>
          {duration ? (
            <span className="trj-activity-meta">{duration}</span>
          ) : null}
        </>
      }
      renderBody={() => (
        <div className="trj-cluster-body">
          {item.tools.map((tool) => {
            const rowKey = `${itemKey}:${tool.key}`;
            return (
              <ToolActionRow
                key={tool.key}
                item={tool}
                expanded={expandedKeys.has(rowKey)}
                onExpandedChange={(next) => setExpanded(rowKey, next)}
                launch={agentLaunches?.[tool.id]}
                onOpenLaunch={onOpenAgentLaunch}
                spawnFocused={focusToolCallId === tool.id}
              />
            );
          })}
        </div>
      )}
      expanded={expanded}
      onExpandedChange={(next) => setExpanded(itemKey, next)}
    />
  );
}

function ReasoningRow({
  item,
  expanded,
  onExpandedChange,
  onOpenUrl,
}: {
  item: ReasoningTimelineItem;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onOpenUrl?: (url: string) => void | Promise<void>;
}) {
  const duration = formatShortDuration(item.durationMs);
  return (
    <Disclosure
      className="trj-activity trj-reasoning"
      summary={
        <>
          <ChevronRight size={13} className="trj-chevron" />
          <Sparkles size={13} className="trj-action-icon" />
          <span className="trj-activity-title">
            {duration ? `Thought for ${duration}` : "Thought"}
          </span>
        </>
      }
      renderBody={() => (
        <div className="trj-reasoning-body">
          <TrajectoryMarkdown text={item.content} onOpenUrl={onOpenUrl} />
        </div>
      )}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    />
  );
}

function serializeValue(value: unknown) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "(payload could not be serialized)";
  }
}

function estimateViewItemSize(item: TrajectoryViewItem | undefined) {
  if (!item) return 40;
  if (item.type === "reasoning") return 30;
  if (item.type === "tools") return item.tools.length === 1 ? 30 : 36;
  const explicitLines = item.content.split("\n").length;
  const wrappedLines = Math.ceil(item.content.length / 88);
  return Math.min(1600, 62 + Math.max(explicitLines, wrappedLines) * 21);
}

function turnExcerpt(item: MessageTimelineItem) {
  const line =
    item.content
      .split("\n")
      .map((candidate) => candidate.trim())
      .find(Boolean) ?? "";
  return line.length > 110 ? `${line.slice(0, 109)}…` : line;
}

function TimelineItemView({
  item,
  itemKey,
  assistantLabel,
  expandedKeys,
  setExpanded,
  onOpenUrl,
  now,
  agentLaunches,
  onOpenAgentLaunch,
  focusToolCallId,
}: {
  item: TrajectoryViewItem;
  itemKey: string;
  assistantLabel: string;
  expandedKeys: Set<string>;
  setExpanded: (key: string, expanded: boolean) => void;
  onOpenUrl?: (url: string) => void | Promise<void>;
  now: number;
  agentLaunches?: Record<string, AgentLaunch>;
  onOpenAgentLaunch?: (toolCallId: string) => void;
  focusToolCallId?: string;
}) {
  if (item.type === "tools") {
    return (
      <ToolCluster
        item={item}
        itemKey={itemKey}
        expandedKeys={expandedKeys}
        setExpanded={setExpanded}
        agentLaunches={agentLaunches}
        onOpenAgentLaunch={onOpenAgentLaunch}
        focusToolCallId={focusToolCallId}
      />
    );
  }
  if (item.type === "reasoning") {
    return (
      <ReasoningRow
        item={item}
        expanded={expandedKeys.has(itemKey)}
        onExpandedChange={(next) => setExpanded(itemKey, next)}
        onOpenUrl={onOpenUrl}
      />
    );
  }
  return (
    <article className={`trj-message role-${item.role}`}>
      <header>
        <strong>{item.role === "user" ? "You" : assistantLabel}</strong>
        <time
          dateTime={item.timestamp}
          title={formatTimestamp(item.timestamp)}
        >
          {formatMessageTimestamp(item.timestamp, now)}
        </time>
      </header>
      <MessageContent
        text={item.content}
        collapseMarkers={item.role === "user"}
        onOpenUrl={onOpenUrl}
      />
    </article>
  );
}

export function TrajectoryRenderer({
  trajectory,
  assistantLabel = "Assistant",
  className = "",
  chrome = "full",
  originalTrajectory,
  loadOriginalTrajectory,
  onOpenUrl,
  metadataCollapsed = false,
  onMetadataCollapsedChange,
  scrollElement,
  agentLaunches,
  onOpenAgentLaunch,
  focusToolCallId,
}: TrajectoryRendererProps) {
  const timeline = useMemo(
    () => buildTrajectoryViewTimeline(trajectory.records),
    [trajectory.records],
  );
  const virtualized = scrollElement !== undefined;
  const timelineVirtualized = virtualized && timeline.length > 0;
  const disclosureScope = `${trajectory.source}:${trajectory.id}`;
  const timelineRef = useRef<HTMLElement>(null);
  const [timelineScrollMargin, setTimelineScrollMargin] = useState(0);
  const [timestampNow, setTimestampNow] = useState(() => Date.now());
  const [expandedActivityKeys, setExpandedActivityKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [loadedOriginalTrajectory, setLoadedOriginalTrajectory] = useState<
    string | undefined
  >(originalTrajectory);
  const [originalTrajectoryLoading, setOriginalTrajectoryLoading] =
    useState(false);
  const [originalTrajectoryError, setOriginalTrajectoryError] = useState<
    string | undefined
  >();
  const originalLoadSequence = useRef(0);
  const getScrollElement = useCallback(
    () => scrollElement ?? null,
    [scrollElement],
  );
  const getTimelineItemKey = useCallback(
    (index: number) => `${disclosureScope}:${timeline[index]?.key ?? index}`,
    [disclosureScope, timeline],
  );
  const estimateTimelineSize = useCallback(
    (index: number) => estimateViewItemSize(timeline[index]),
    [timeline],
  );
  const timelineVirtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: virtualized ? timeline.length : 0,
    enabled: virtualized,
    estimateSize: estimateTimelineSize,
    gap: 3,
    getItemKey: getTimelineItemKey,
    getScrollElement,
    overscan: 6,
    scrollMargin: timelineScrollMargin,
  });
  const setActivityExpanded = useCallback(
    (itemKey: string, expanded: boolean) => {
      setExpandedActivityKeys((current) => {
        if (current.has(itemKey) === expanded) return current;
        const next = new Set(current);
        if (expanded) {
          next.add(itemKey);
        } else {
          next.delete(itemKey);
        }
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    const interval = window.setInterval(
      () => setTimestampNow(Date.now()),
      60_000,
    );
    return () => window.clearInterval(interval);
  }, []);

  const turns = useMemo(
    () =>
      timeline.flatMap((item, index) =>
        item.type === "message" && item.role === "user" ? [index] : [],
      ),
    [timeline],
  );
  // The bar is a spine for long sessions; a session that fits on screen
  // doesn't need navigation chrome floating over it.
  const viewportHeight = scrollElement?.clientHeight ?? 0;
  const showTurnBar =
    timelineVirtualized &&
    turns.length >= 2 &&
    viewportHeight > 0 &&
    timelineVirtualizer.getTotalSize() > viewportHeight + 40;
  const scrollOffset = timelineVirtualizer.scrollOffset ?? 0;
  const virtualItems = timelineVirtualized
    ? timelineVirtualizer.getVirtualItems()
    : [];
  const firstVisibleIndex =
    virtualItems.find((item) => item.end > scrollOffset + 56)?.index ??
    virtualItems[0]?.index ??
    0;
  const currentTurnPosition = turns.reduce(
    (position, turnIndex, index) =>
      turnIndex <= firstVisibleIndex ? index : position,
    0,
  );

  const scrollToTurn = useCallback(
    (position: number) => {
      const index = turns[position];
      if (index === undefined || !scrollElement) return;
      try {
        const [offset] =
          timelineVirtualizer.getOffsetForIndex(index, "start") ?? [];
        if (typeof offset === "number") {
          scrollElement.scrollTo({ top: Math.max(0, offset - 52) });
          return;
        }
      } catch {
        // Fall back to the virtualizer's own alignment below.
      }
      timelineVirtualizer.scrollToIndex(index, { align: "start" });
    },
    [scrollElement, timelineVirtualizer, turns],
  );

  useEffect(() => {
    if (!timelineVirtualized || turns.length < 2) return;
    const step = (event: KeyboardEvent) => {
      const horizontal =
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight");
      const vertical =
        event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown");
      if ((!horizontal && !vertical) || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          [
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
          ].join(","),
        )
      ) {
        return;
      }
      event.preventDefault();
      const direction =
        event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const next = Math.min(
        turns.length - 1,
        Math.max(0, currentTurnPosition + direction),
      );
      scrollToTurn(next);
    };
    window.addEventListener("keydown", step);
    return () => window.removeEventListener("keydown", step);
  }, [
    currentTurnPosition,
    scrollToTurn,
    timelineVirtualized,
    turns.length,
  ]);

  useEffect(() => {
    const timelineElement = timelineRef.current;
    if (!scrollElement || !timelineElement) return;
    const updateScrollMargin = () => {
      const scrollRect = scrollElement.getBoundingClientRect();
      const timelineRect = timelineElement.getBoundingClientRect();
      const nextMargin =
        timelineRect.top - scrollRect.top + scrollElement.scrollTop;
      setTimelineScrollMargin((current) =>
        Math.abs(current - nextMargin) < 0.5 ? current : nextMargin,
      );
    };
    updateScrollMargin();
    const observer = new ResizeObserver(updateScrollMargin);
    observer.observe(scrollElement);
    observer.observe(timelineElement);
    if (timelineElement.parentElement) {
      observer.observe(timelineElement.parentElement);
    }
    return () => observer.disconnect();
  }, [scrollElement, disclosureScope]);

  useEffect(() => {
    setExpandedActivityKeys((current) =>
      current.size === 0 ? current : new Set(),
    );
  }, [disclosureScope]);

  // Calls that spawned linked agent sessions are navigation, not noise:
  // clusters holding them open up front so their "Open agent" affordances
  // are reachable without excavation. Runs once per session (and when the
  // launch set changes), so a reader can still collapse them afterwards.
  useEffect(() => {
    const launchIds = new Set(Object.keys(agentLaunches ?? {}));
    if (launchIds.size === 0) return;
    setExpandedActivityKeys((current) => {
      let next: Set<string> | undefined;
      for (const item of timeline) {
        if (item.type !== "tools" || item.tools.length < 2) continue;
        if (!item.tools.some((tool) => launchIds.has(tool.id))) continue;
        const key = `${disclosureScope}:${item.key}`;
        if ((next ?? current).has(key)) continue;
        next = next ?? new Set(current);
        next.add(key);
      }
      return next ?? current;
    });
  }, [agentLaunches, disclosureScope, timeline]);

  // Returning from an agent's transcript lands the reader on the exact call
  // that spawned it: open the containing cluster, scroll it into view, and
  // let the `is-spawn-focus` class mark the row.
  useEffect(() => {
    if (!focusToolCallId) return;
    const index = timeline.findIndex(
      (item) =>
        item.type === "tools" &&
        item.tools.some((tool) => tool.id === focusToolCallId),
    );
    if (index < 0) return;
    const item = timeline[index];
    if (item.type === "tools" && item.tools.length > 1) {
      setActivityExpanded(`${disclosureScope}:${item.key}`, true);
    }
    const frame = window.requestAnimationFrame(() => {
      if (virtualized) {
        timelineVirtualizer.scrollToIndex(index, { align: "center" });
        return;
      }
      timelineRef.current
        ?.querySelector(".is-spawn-focus")
        ?.scrollIntoView({ block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
    // Re-running on every virtualizer tick would fight the reader's own
    // scrolling; only a new focus target (or a remount) may move the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disclosureScope, focusToolCallId, timeline]);

  useEffect(() => {
    originalLoadSequence.current += 1;
    setLoadedOriginalTrajectory(originalTrajectory);
    setOriginalTrajectoryLoading(false);
    setOriginalTrajectoryError(undefined);
    return () => {
      originalLoadSequence.current += 1;
    };
  }, [disclosureScope, originalTrajectory]);

  const loadOriginalWhenExpanded = (expanded: boolean) => {
    if (
      !expanded ||
      loadedOriginalTrajectory !== undefined ||
      originalTrajectoryLoading ||
      !loadOriginalTrajectory
    ) {
      return;
    }
    const sequence = ++originalLoadSequence.current;
    setOriginalTrajectoryLoading(true);
    setOriginalTrajectoryError(undefined);
    void loadOriginalTrajectory()
      .then((value) => {
        if (originalLoadSequence.current !== sequence) return;
        if (value === null) {
          setOriginalTrajectoryError(
            "The original trajectory is no longer available.",
          );
        } else {
          setLoadedOriginalTrajectory(value);
        }
      })
      .catch(() => {
        if (originalLoadSequence.current === sequence) {
          setOriginalTrajectoryError("Could not load the original trajectory.");
        }
      })
      .finally(() => {
        if (originalLoadSequence.current === sequence) {
          setOriginalTrajectoryLoading(false);
        }
      });
  };

  const currentTurnItem = showTurnBar
    ? timeline[turns[currentTurnPosition] ?? -1]
    : undefined;

  return (
    <div className={`trj-renderer${className ? ` ${className}` : ""}`}>
      {chrome === "full" ? (
        <Metadata
          trajectory={trajectory}
          collapsed={metadataCollapsed}
          onCollapsedChange={onMetadataCollapsedChange}
        />
      ) : null}
      {trajectory.syncError && timeline.length > 0 ? (
        <div className="trj-notice is-error">
          <AlertTriangle size={15} />
          <span>
            {chrome === "full"
              ? trajectory.syncError
              : "Part of this session couldn't be read. The original file is untouched — details are in the Inspector."}
          </span>
        </div>
      ) : null}
      {chrome === "full" && trajectory.diagnostics.length ? (
        <Disclosure
          key={`diagnostics-${disclosureScope}`}
          className="trj-diagnostics"
          summary={
            <>
              <ChevronRight size={13} className="trj-chevron" />
              <AlertTriangle size={13} />
              {trajectory.diagnostics.length} normalization diagnostic
              {trajectory.diagnostics.length === 1 ? "" : "s"}
            </>
          }
          renderBody={() => (
            <ul>
              {trajectory.diagnostics.map((diagnostic, index) => (
                <li key={`${diagnostic.code}-${index}`}>
                  <code>{diagnostic.code}</code>
                  <span>{diagnostic.message}</span>
                  {diagnostic.inputLine !== undefined ? (
                    <small>input line {diagnostic.inputLine}</small>
                  ) : diagnostic.recordIndex !== undefined ? (
                    <small>record {diagnostic.recordIndex}</small>
                  ) : null}
                  {diagnostic.count !== undefined ? (
                    <small>×{diagnostic.count}</small>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        />
      ) : null}
      {showTurnBar && currentTurnItem?.type === "message" ? (
        <div className="trj-turnbar" role="navigation" aria-label="Prompts">
          <button
            type="button"
            className="trj-turnbar-step"
            aria-label="Previous prompt (← or ⌥↑)"
            title="Previous prompt (← or ⌥↑)"
            disabled={currentTurnPosition <= 0}
            onClick={() => scrollToTurn(currentTurnPosition - 1)}
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            className="trj-turnbar-current"
            title="Back to this prompt"
            onClick={() => scrollToTurn(currentTurnPosition)}
          >
            <span className="trj-turnbar-count">
              {currentTurnPosition + 1} of {turns.length}
            </span>
            <span className="trj-turnbar-text">
              {turnExcerpt(currentTurnItem)}
            </span>
          </button>
          {turns.length <= 20 ? (
            <span className="trj-turnbar-ticks" aria-hidden="true">
              {turns.map((turnIndex, index) => (
                <button
                  key={turnIndex}
                  type="button"
                  tabIndex={-1}
                  className={`trj-turnbar-tick${
                    index === currentTurnPosition ? " is-current" : ""
                  }`}
                  onClick={() => scrollToTurn(index)}
                />
              ))}
            </span>
          ) : null}
          <button
            type="button"
            className="trj-turnbar-step"
            aria-label="Next prompt (→ or ⌥↓)"
            title="Next prompt (→ or ⌥↓)"
            disabled={currentTurnPosition >= turns.length - 1}
            onClick={() => scrollToTurn(currentTurnPosition + 1)}
          >
            <ChevronDown size={13} />
          </button>
        </div>
      ) : null}
      <section
        ref={timelineRef}
        className={`trj-timeline${timelineVirtualized ? " is-virtualized" : ""}`}
        aria-label="Trajectory records"
        style={
          timelineVirtualized
            ? { height: timelineVirtualizer.getTotalSize() }
            : undefined
        }
      >
        {timelineVirtualized
          ? virtualItems.map((virtualRow) => {
              const item = timeline[virtualRow.index];
              if (!item) return null;
              const itemKey = `${disclosureScope}:${item.key}`;
              return (
                <div
                  key={virtualRow.key}
                  ref={timelineVirtualizer.measureElement}
                  className="trj-virtual-item"
                  data-index={virtualRow.index}
                  style={{
                    transform: `translateY(${
                      virtualRow.start - timelineScrollMargin
                    }px)`,
                  }}
                >
                  <TimelineItemView
                    item={item}
                    itemKey={itemKey}
                    assistantLabel={assistantLabel}
                    expandedKeys={expandedActivityKeys}
                    setExpanded={setActivityExpanded}
                    onOpenUrl={onOpenUrl}
                    now={timestampNow}
                    agentLaunches={agentLaunches}
                    onOpenAgentLaunch={onOpenAgentLaunch}
                    focusToolCallId={focusToolCallId}
                  />
                </div>
              );
            })
          : timeline.map((item) => {
              const itemKey = `${disclosureScope}:${item.key}`;
              return (
                <TimelineItemView
                  key={itemKey}
                  item={item}
                  itemKey={itemKey}
                  assistantLabel={assistantLabel}
                  expandedKeys={expandedActivityKeys}
                  setExpanded={setActivityExpanded}
                  onOpenUrl={onOpenUrl}
                  now={timestampNow}
                  agentLaunches={agentLaunches}
                  onOpenAgentLaunch={onOpenAgentLaunch}
                  focusToolCallId={focusToolCallId}
                />
              );
            })}
        {timeline.length === 0 ? (
          <div className="trj-empty">
            {chrome === "minimal"
              ? "Nothing was said in this session. The original file is untouched on disk."
              : "This trajectory has no renderable records."}
          </div>
        ) : null}
      </section>
      {chrome === "full" ? (
        <Disclosure
          key={`raw-normalized-${disclosureScope}`}
          className="trj-raw"
          summary={
            <>
              <ChevronRight size={13} className="trj-chevron" />
              Raw normalized trajectory
            </>
          }
          renderBody={() => (
            <pre>{JSON.stringify(trajectory.records, null, 2)}</pre>
          )}
        />
      ) : null}
      {chrome === "full" &&
      trajectory.syncError &&
      (originalTrajectory !== undefined || loadOriginalTrajectory) ? (
        <Disclosure
          key={`raw-original-${disclosureScope}`}
          className="trj-raw trj-original"
          summary={
            <>
              <ChevronRight size={13} className="trj-chevron" />
              Original trajectory
            </>
          }
          renderBody={() =>
            loadedOriginalTrajectory !== undefined ? (
              <pre>{loadedOriginalTrajectory}</pre>
            ) : (
              <div className="trj-original-state" role="status">
                {originalTrajectoryLoading
                  ? "Loading original trajectory…"
                  : originalTrajectoryError}
              </div>
            )
          }
          onExpandedChange={loadOriginalWhenExpanded}
        />
      ) : null}
    </div>
  );
}
