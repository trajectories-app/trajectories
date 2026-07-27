import ClaudeCode from "@meteor-icons/react/icons/claude-code";
import Crab from "@meteor-icons/react/icons/crab";
import Openai from "@meteor-icons/react/icons/openai";
import {
  BrainCircuit,
  Feather,
  Hand,
  Pi,
  Terminal,
  Waypoints,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import type { TrajectorySource } from "../types";

/**
 * A consistent outline vocabulary for agent sources.
 *
 * Meteor supplies the agent/provider marks it has: Claude Code, OpenAI for
 * Codex, and a crab for OpenClaw. The remaining sources use semantic Lucide
 * marks so every icon shares the same 24px grid, round caps, and 2px stroke.
 */
interface OutlineIconProps extends SVGProps<SVGSVGElement> {
  size?: string | number;
  strokeWidth?: string | number;
}

type OutlineIcon = ComponentType<OutlineIconProps>;

const SOURCE_ICONS: Record<TrajectorySource, OutlineIcon> = {
  "claude-code": ClaudeCode,
  codex: Openai,
  "letta-code": BrainCircuit,
  deepagents: Waypoints,
  hermes: Feather,
  openclaw: Crab,
  openhands: Hand,
  pi: Pi,
};

export function SourceIcon({
  source,
  size = 16,
}: {
  source: TrajectorySource;
  size?: number;
}) {
  // Cached data can contain a source added by a newer build. Keep that case
  // legible without incorrectly assigning another agent's identity.
  const Icon =
    (SOURCE_ICONS as Partial<Record<string, OutlineIcon>>)[source] ??
    (Terminal as OutlineIcon);

  return (
    <Icon
      size={size}
      strokeWidth={2}
      aria-hidden="true"
      focusable="false"
    />
  );
}
