export interface TrajectoryMetaRecord {
  role: "meta";
  source: string;
  cwd?: string;
  git_branch?: string;
  model?: string;
}

export interface TrajectoryToolCall {
  id: string;
  name: string;
  args: string;
}

export interface TrajectoryConversationRecord {
  role: "user" | "assistant" | "reasoning";
  content: string | null;
  timestamp: string;
  tool_calls?: TrajectoryToolCall[];
}

export interface TrajectoryToolRecord {
  role: "tool";
  tool_call_id: string;
  content: string;
  timestamp: string;
}

export type TrajectoryRecord =
  | TrajectoryMetaRecord
  | TrajectoryConversationRecord
  | TrajectoryToolRecord;

export interface TrajectoryDiagnostic {
  code: string;
  message: string;
  inputLine?: number;
  recordIndex?: number;
  count?: number;
}

export interface RenderableTrajectory {
  id: string;
  source: string;
  path?: string;
  title?: string;
  updatedAt?: string;
  sizeBytes?: number;
  records: TrajectoryRecord[];
  diagnostics: TrajectoryDiagnostic[];
  syncError?: string;
}

export interface MessageTimelineItem {
  type: "message";
  key: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

export interface ReasoningTimelineItem {
  type: "reasoning";
  key: string;
  content: string;
  timestamp: string;
  /** Time until the next record, when both timestamps are usable. */
  durationMs?: number;
}

export interface ToolTimelineItem {
  type: "tool";
  key: string;
  id: string;
  name: string;
  args: unknown;
  rawArgs: string;
  result?: string;
  timestamp: string;
  resultTimestamp?: string;
  orphaned: boolean;
}

export type TrajectoryTimelineItem =
  | MessageTimelineItem
  | ReasoningTimelineItem
  | ToolTimelineItem;

/** A run of consecutive tool calls, presented as one activity cluster. */
export interface ToolGroupTimelineItem {
  type: "tools";
  key: string;
  tools: ToolTimelineItem[];
}

export type TrajectoryViewItem =
  | MessageTimelineItem
  | ReasoningTimelineItem
  | ToolGroupTimelineItem;

/**
 * A spawned-agent transcript reachable from a tool call, keyed by the tool
 * call id that launched it. The host application resolves the target and
 * performs the navigation.
 */
export interface AgentSessionLink {
  /** Short human label for the agent's transcript, e.g. its description. */
  label?: string;
  onOpen: () => void;
}

export interface TrajectoryStats {
  messages: number;
  userMessages: number;
  assistantMessages: number;
  reasoningSteps: number;
  toolCalls: number;
  toolResults: number;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
}
