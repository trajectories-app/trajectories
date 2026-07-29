import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TrajectoryRenderer,
  type TrajectoryRendererProps,
} from "../packages/trajectory-renderer/src/TrajectoryRenderer";
import type { RenderableTrajectory } from "../packages/trajectory-renderer/src/types";

const trajectory: RenderableTrajectory = {
  id: "parent-session",
  source: "claude-code",
  title: "Session that spawned an agent",
  records: [
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "toolu_spawn",
          name: "Task",
          args: '{"description":"Audit the cache layer","prompt":"…"}',
        },
      ],
      timestamp: "2026-07-27T00:00:00.000Z",
    },
    {
      role: "tool",
      tool_call_id: "toolu_spawn",
      content: "Agent finished.",
      timestamp: "2026-07-27T00:05:00.000Z",
    },
  ],
  diagnostics: [],
};

test("tool calls with a linked agent session grow an open-agent affordance", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory,
      agentLaunches: { toolu_spawn: { label: "Audit the cache layer" } },
      onOpenAgentLaunch: () => {},
    }),
  );

  assert.match(
    markup,
    /aria-label="Open agent session — Audit the cache layer"/,
  );
  assert.match(markup, /class="trj-agent-open"/);
});

test("no affordance renders without launches or without a navigation handler", () => {
  const cases: Array<Partial<TrajectoryRendererProps>> = [
    {},
    { agentLaunches: { toolu_spawn: { label: "Audit" } } },
    {
      agentLaunches: { other_call: { label: "Audit" } },
      onOpenAgentLaunch: () => {},
    },
  ];
  for (const props of cases) {
    const markup = renderToStaticMarkup(
      createElement(TrajectoryRenderer, { trajectory, ...props }),
    );
    assert.doesNotMatch(markup, /trj-agent-open/);
  }
});

test("the focused spawning call is marked for scroll-and-highlight", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory,
      focusToolCallId: "toolu_spawn",
    }),
  );
  assert.match(markup, /trj-action is-spawn-focus/);

  const unfocused = renderToStaticMarkup(
    createElement(TrajectoryRenderer, { trajectory }),
  );
  assert.doesNotMatch(unfocused, /is-spawn-focus/);
});
