export type TrajectorySource =
  | "claude-code"
  | "codex"
  | "deepagents"
  | "hermes"
  | "letta-code"
  | "openclaw"
  | "openhands"
  | "pi";

export interface SourceDefinition {
  id: TrajectorySource;
  label: string;
  shortLabel: string;
  description: string;
  accent: string;
}

export interface TrajectoryListing {
  id: string;
  path?: string;
  updatedAt?: string;
  title?: string;
  sizeBytes?: number;
}

export interface TrajectoryDiagnostic {
  code: string;
  message: string;
  inputLine?: number;
  recordIndex?: number;
  count?: number;
}

export interface MetaRecord {
  role: "meta";
  source: string;
  cwd?: string;
  git_branch?: string;
  model?: string;
}

export interface ConversationRecord {
  role: "user" | "assistant" | "reasoning";
  content: string | null;
  timestamp: string;
  tool_calls?: Array<{ id: string; name: string; args: string }>;
}

export interface ToolRecord {
  role: "tool";
  tool_call_id: string;
  content: string;
  timestamp: string;
}

export type NormalizedRecord = MetaRecord | ConversationRecord | ToolRecord;

/**
 * Present on sessions that were spawned as a subagent of another session in
 * the same source. `parentId` names the spawning session; `toolUseId` names
 * the tool call inside the parent transcript that launched this agent.
 */
export interface TrajectoryAgentLink {
  /**
   * The session — or, for agents spawned by other agents, the agent —
   * whose transcript contains the call that launched this one.
   */
  parentId: string;
  agentType?: string;
  description?: string;
  toolUseId?: string;
  /** For agents spawned by a Workflow run: the run directory's id. */
  workflowRunId?: string;
}

export interface TrajectorySummary extends TrajectoryListing {
  source: TrajectorySource;
  syncError?: string;
  model?: string;
  cwd?: string;
  gitBranch?: string;
  agent?: TrajectoryAgentLink;
}

export interface StoredTrajectory extends TrajectorySummary {
  records: NormalizedRecord[];
  diagnostics: TrajectoryDiagnostic[];
}

export interface SourceLibrary {
  source: TrajectorySource;
  trajectories: TrajectorySummary[];
  syncedAt?: string;
  complete: boolean;
  error?: string;
}

export interface LibraryState {
  version: 2;
  firstLaunch: boolean;
  sources: Partial<Record<TrajectorySource, SourceLibrary>>;
  warning?: string;
}
