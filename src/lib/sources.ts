import type { SourceDefinition, TrajectorySource } from "../types";

export const SOURCES: readonly SourceDefinition[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    shortLabel: "Claude",
    description: "Anthropic Claude Code JSONL sessions",
    accent: "#d98b62",
  },
  {
    id: "codex",
    label: "Codex",
    shortLabel: "Codex",
    description: "OpenAI Codex rollout sessions",
    accent: "#86d7bd",
  },
  {
    id: "letta-code",
    label: "Letta Code",
    shortLabel: "Letta",
    description: "Letta Code conversation transcripts",
    accent: "#9e8df2",
  },
  {
    id: "deepagents",
    label: "Deep Agents",
    shortLabel: "Deep",
    description: "LangGraph checkpoint sessions",
    accent: "#67a8e8",
  },
  {
    id: "hermes",
    label: "Hermes",
    shortLabel: "Hermes",
    description: "Hermes Agent SQLite sessions",
    accent: "#e4b65c",
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    shortLabel: "Claw",
    description: "OpenClaw agent sessions",
    accent: "#e56b76",
  },
  {
    id: "openhands",
    label: "OpenHands",
    shortLabel: "Hands",
    description: "OpenHands event sessions",
    accent: "#6fcb8c",
  },
  {
    id: "pi",
    label: "pi",
    shortLabel: "pi",
    description: "pi coding agent sessions",
    accent: "#d2c46f",
  },
] as const;

export const SOURCE_IDS = SOURCES.map((source) => source.id);

export function sourceDefinition(id: TrajectorySource): SourceDefinition {
  return SOURCES.find((source) => source.id === id) ?? SOURCES[0];
}

export function isTrajectorySource(value: string): value is TrajectorySource {
  return SOURCE_IDS.some((source) => source === value);
}
