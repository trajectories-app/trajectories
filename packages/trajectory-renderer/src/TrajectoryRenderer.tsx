import {
  AlertTriangle,
  Box,
  Brain,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  Code2,
  GitBranch,
  HardDrive,
  MessageSquare,
  Wrench,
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
  buildTrajectoryTimeline,
  trajectoryMeta,
  trajectoryStats,
} from "./model";
import { MessageContent } from "./MessageContent";
import { TrajectoryMarkdown } from "./TrajectoryMarkdown";
import type {
  RenderableTrajectory,
  ToolTimelineItem,
  TrajectoryTimelineItem,
} from "./types";

export interface TrajectoryRendererProps {
  trajectory: RenderableTrajectory;
  assistantLabel?: string;
  className?: string;
  originalTrajectory?: string;
  loadOriginalTrajectory?: () => Promise<string | null>;
  onOpenUrl?: (url: string) => void | Promise<void>;
  metadataCollapsed?: boolean;
  onMetadataCollapsedChange?: (collapsed: boolean) => void;
  scrollElement?: HTMLElement | null;
}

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

function formatTimestamp(timestamp: string | undefined) {
  if (!timestamp) return undefined;
  const value = new Date(timestamp);
  if (Number.isNaN(value.valueOf())) return timestamp;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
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
        <Brain size={13} /> {stats.reasoningSteps} reasoning steps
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

function ToolActivity({
  item,
  expanded,
  onExpandedChange,
}: {
  item: ToolTimelineItem;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const summary = toolSummary(item);
  return (
    <Disclosure
      className={`trj-activity trj-tool${item.orphaned ? " is-orphaned" : ""}`}
      summary={
        <>
          <ChevronRight size={13} className="trj-chevron" />
          <Wrench size={13} />
          <span className="trj-activity-title">{summary}</span>
          <span className="trj-activity-meta">
            {item.result === undefined
              ? "no result"
              : `${item.result.length.toLocaleString()} chars`}
          </span>
        </>
      }
      renderBody={() => (
        <>
          {item.args !== undefined ? (
            <div className="trj-payload">
              <span>Input</span>
              <pre>{serializeValue(item.args)}</pre>
            </div>
          ) : null}
          {item.result !== undefined ? (
            <div className="trj-payload">
              <span>Result</span>
              <pre>{item.result}</pre>
            </div>
          ) : null}
          <div className="trj-record-time">
            {formatTimestamp(item.timestamp)}
          </div>
        </>
      )}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    />
  );
}

function toolSummary(item: ToolTimelineItem) {
  const args =
    item.args && typeof item.args === "object" && !Array.isArray(item.args)
      ? (item.args as Record<string, unknown>)
      : undefined;
  const candidate = args?.cmd ?? args?.command ?? args?.file_path ?? args?.path;
  return typeof candidate === "string" && candidate
    ? `${item.name} ${candidate}`
    : item.orphaned
      ? `Unmatched result · ${item.id}`
      : item.name;
}

function serializeValue(value: unknown) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "(payload could not be serialized)";
  }
}

function estimateTimelineItemSize(item: TrajectoryTimelineItem | undefined) {
  if (!item) return 40;
  if (item.type !== "message") return 32;
  const explicitLines = item.content.split("\n").length;
  const wrappedLines = Math.ceil(item.content.length / 88);
  return Math.min(1600, 62 + Math.max(explicitLines, wrappedLines) * 21);
}

function TimelineItem({
  item,
  assistantLabel,
  expanded,
  onExpandedChange,
  onOpenUrl,
}: {
  item: TrajectoryTimelineItem;
  assistantLabel: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onOpenUrl?: (url: string) => void | Promise<void>;
}) {
  if (item.type === "tool") {
    return (
      <ToolActivity
        item={item}
        expanded={expanded}
        onExpandedChange={onExpandedChange}
      />
    );
  }
  if (item.type === "reasoning") {
    return (
      <Disclosure
        className="trj-activity trj-reasoning"
        summary={
          <>
            <ChevronRight size={13} className="trj-chevron" />
            <Brain size={13} />
            <span className="trj-activity-title">Reasoning</span>
            <span className="trj-activity-meta">
              {item.content.length.toLocaleString()} chars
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
  return (
    <article className={`trj-message role-${item.role}`}>
      <header>
        <strong>{item.role === "user" ? "You" : assistantLabel}</strong>
        <time dateTime={item.timestamp}>{formatTimestamp(item.timestamp)}</time>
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
  originalTrajectory,
  loadOriginalTrajectory,
  onOpenUrl,
  metadataCollapsed = false,
  onMetadataCollapsedChange,
  scrollElement,
}: TrajectoryRendererProps) {
  const timeline = useMemo(
    () => buildTrajectoryTimeline(trajectory.records),
    [trajectory.records],
  );
  const virtualized = scrollElement !== undefined;
  const timelineVirtualized = virtualized && timeline.length > 0;
  const disclosureScope = `${trajectory.source}:${trajectory.id}`;
  const timelineRef = useRef<HTMLElement>(null);
  const [timelineScrollMargin, setTimelineScrollMargin] = useState(0);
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
    (index: number) => estimateTimelineItemSize(timeline[index]),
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

  return (
    <div className={`trj-renderer${className ? ` ${className}` : ""}`}>
      <Metadata
        trajectory={trajectory}
        collapsed={metadataCollapsed}
        onCollapsedChange={onMetadataCollapsedChange}
      />
      {trajectory.syncError && timeline.length > 0 ? (
        <div className="trj-notice is-error">
          <AlertTriangle size={15} />
          <span>{trajectory.syncError}</span>
        </div>
      ) : null}
      {trajectory.diagnostics.length ? (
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
          ? timelineVirtualizer.getVirtualItems().map((virtualRow) => {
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
                  <TimelineItem
                    item={item}
                    assistantLabel={assistantLabel}
                    expanded={expandedActivityKeys.has(itemKey)}
                    onExpandedChange={(expanded) =>
                      setActivityExpanded(itemKey, expanded)
                    }
                    onOpenUrl={onOpenUrl}
                  />
                </div>
              );
            })
          : timeline.map((item) => {
              const itemKey = `${disclosureScope}:${item.key}`;
              return (
                <TimelineItem
                  key={itemKey}
                  item={item}
                  assistantLabel={assistantLabel}
                  expanded={expandedActivityKeys.has(itemKey)}
                  onExpandedChange={(expanded) =>
                    setActivityExpanded(itemKey, expanded)
                  }
                  onOpenUrl={onOpenUrl}
                />
              );
            })}
        {timeline.length === 0 ? (
          <div className="trj-empty">This trajectory has no renderable records.</div>
        ) : null}
      </section>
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
      {trajectory.syncError &&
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
