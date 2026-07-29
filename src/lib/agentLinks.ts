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

/**
 * Maps every tool call in a parent transcript that references one of the
 * parent's agent sessions to that session: the spawning call (via the
 * sidecar's `toolUseId`) and any follow-up message calls addressed to the
 * agent's id. Records may be absent while the transcript is still loading —
 * spawn links resolve from the summaries alone.
 */
export function agentCallTargets(
  records: NormalizedRecord[] | undefined,
  children: TrajectorySummary[],
): Map<string, TrajectorySummary> {
  const targets = new Map<string, TrajectorySummary>();
  const childrenById = new Map(children.map((child) => [child.id, child]));
  for (const child of children) {
    const toolUseId = child.agent?.toolUseId;
    if (toolUseId) targets.set(toolUseId, child);
  }
  if (childrenById.size === 0) return targets;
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
          targets.set(call.id, child);
          break;
        }
      }
    }
  }
  return targets;
}
