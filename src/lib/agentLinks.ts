import type { NormalizedRecord, TrajectorySummary } from "../types";

// Follow-up messages to a running agent (Claude Code's SendMessage and
// close cousins), matched on the tool name's tail so MCP-style prefixes
// still classify.
const AGENT_MESSAGE_NAME = /^(sendmessage|send_message|message_agent)$/;
// Argument keys observed to carry the target agent's id. Real transcripts
// populate both `to` and `recipient`; the rest are defensive aliases.
const AGENT_RECIPIENT_KEYS = ["to", "recipient", "agent_id", "agentId"];

function coreToolName(name: string): string {
  const tail = name.split(/__|[./:]/).filter(Boolean).at(-1) ?? name;
  return tail.toLowerCase();
}

/** Short human label for a linked agent session. */
export function agentLaunchLabel(child: TrajectorySummary): string {
  return (
    child.agent?.description ??
    child.agent?.agentType ??
    child.title ??
    child.id
  );
}

/** Display phrase for an agent's type; harness ids read as prose. */
export function agentTypeLabel(
  agent: NonNullable<TrajectorySummary["agent"]>,
): string {
  if (agent.agentType === "workflow-subagent") return "Workflow agent";
  return agent.agentType ? `${agent.agentType} agent` : "Agent";
}

/**
 * The tool call that launched a workflow run: its result names the run's
 * transcript directory (`…/subagents/workflows/<runId>`), which is the only
 * durable association the transcript records.
 */
export function workflowCallId(
  records: NormalizedRecord[] | undefined,
  workflowRunId: string,
): string | undefined {
  for (const record of records ?? []) {
    if (record.role !== "tool") continue;
    if (record.content.includes(`workflows/${workflowRunId}`)) {
      return record.tool_call_id;
    }
  }
  return undefined;
}

export interface AgentCallTarget {
  target: TrajectorySummary;
  label: string;
}

/**
 * Maps every tool call in a parent transcript that references one of the
 * parent's agent sessions to a session it can open: the spawning Task call
 * (via the sidecar's `toolUseId`), follow-up message calls addressed to an
 * agent's id, and Workflow launches (which open the run's first agent).
 * Records may be absent while the transcript is still loading — spawn links
 * resolve from the summaries alone.
 */
export function agentCallTargets(
  records: NormalizedRecord[] | undefined,
  children: TrajectorySummary[],
): Map<string, AgentCallTarget> {
  const targets = new Map<string, AgentCallTarget>();
  const childrenById = new Map(children.map((child) => [child.id, child]));
  const workflowRuns = new Map<string, TrajectorySummary[]>();
  for (const child of children) {
    const toolUseId = child.agent?.toolUseId;
    if (toolUseId) {
      targets.set(toolUseId, {
        target: child,
        label: agentLaunchLabel(child),
      });
    }
    const runId = child.agent?.workflowRunId;
    if (runId) {
      const run = workflowRuns.get(runId) ?? [];
      run.push(child);
      workflowRuns.set(runId, run);
    }
  }

  for (const [runId, run] of workflowRuns) {
    const callId = workflowCallId(records, runId);
    if (callId === undefined || targets.has(callId)) continue;
    const first = [...run].sort((left, right) =>
      (left.updatedAt ?? "").localeCompare(right.updatedAt ?? ""),
    )[0];
    targets.set(callId, {
      target: first,
      label: `${run.length} workflow agent${run.length === 1 ? "" : "s"}`,
    });
  }

  if (childrenById.size > 0) {
    for (const record of records ?? []) {
      if (record.role === "meta" || record.role === "tool") continue;
      for (const call of record.tool_calls ?? []) {
        if (targets.has(call.id)) continue;
        if (!AGENT_MESSAGE_NAME.test(coreToolName(call.name))) continue;
        let args: unknown;
        try {
          args = JSON.parse(call.args);
        } catch {
          continue;
        }
        if (typeof args !== "object" || args === null) continue;
        for (const key of AGENT_RECIPIENT_KEYS) {
          const value = (args as Record<string, unknown>)[key];
          const child = typeof value === "string"
            ? childrenById.get(value)
            : undefined;
          if (child) {
            targets.set(call.id, {
              target: child,
              label: agentLaunchLabel(child),
            });
            break;
          }
        }
      }
    }
  }
  return targets;
}
