import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TrajectoryRenderer } from "../packages/trajectory-renderer/src/TrajectoryRenderer";
import type { RenderableTrajectory } from "../packages/trajectory-renderer/src/types";

const trajectory: RenderableTrajectory = {
  id: "collapsed-session",
  source: "codex",
  title: "Verify collapsed activity",
  records: [
    {
      role: "reasoning",
      content: "reasoning body that should start unmounted",
      timestamp: "2026-07-27T00:00:00.000Z",
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call-1",
          name: "custom_tool",
          args: '{"privateInput":"input body that should start unmounted"}',
        },
      ],
      timestamp: "2026-07-27T00:00:01.000Z",
    },
    {
      role: "tool",
      tool_call_id: "call-1",
      content: "result body that should start unmounted",
      timestamp: "2026-07-27T00:00:02.000Z",
    },
  ],
  diagnostics: [
    {
      code: "test_diagnostic",
      message: "diagnostic body that should start unmounted",
    },
  ],
  syncError: "Could not normalize",
};

test("activity and raw disclosures start collapsed with deferred bodies", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory,
      originalTrajectory: "original body that should start unmounted",
    }),
  );

  assert.match(markup, /<details class="trj-activity trj-reasoning">/);
  assert.match(
    markup,
    /class="trj-activity-title">Thought for 1s<\/span>/,
  );
  assert.match(markup, /<details class="trj-activity trj-action">/);
  assert.match(
    markup,
    /class="trj-activity-title"[^>]*>Custom tool<\/span><span class="trj-activity-meta">1 line<\/span>/,
  );
  assert.match(markup, /<details class="trj-diagnostics">/);
  assert.match(markup, /<details class="trj-raw">/);
  assert.match(markup, /<details class="trj-raw trj-original">/);
  assert.doesNotMatch(markup, /<details[^>]* open/);
  assert.doesNotMatch(markup, /reasoning body that should start unmounted/);
  assert.doesNotMatch(markup, /input body that should start unmounted/);
  assert.doesNotMatch(markup, /result body that should start unmounted/);
  assert.doesNotMatch(markup, /diagnostic body that should start unmounted/);
  assert.doesNotMatch(markup, /original body that should start unmounted/);
  assert.doesNotMatch(markup, /&quot;role&quot;/);
});

test("available original trajectories remain unloaded until expanded", () => {
  let loads = 0;
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory,
      loadOriginalTrajectory: async () => {
        loads += 1;
        return "deferred original";
      },
    }),
  );

  assert.match(markup, /<details class="trj-raw trj-original">/);
  assert.doesNotMatch(markup, /deferred original/);
  assert.equal(loads, 0);
});

test("minimal chrome renders the conversation without overview or raw views", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, { trajectory, chrome: "minimal" }),
  );

  assert.doesNotMatch(markup, /trj-overview/);
  assert.doesNotMatch(markup, /trj-diagnostics/);
  assert.doesNotMatch(markup, /trj-raw/);
  assert.doesNotMatch(markup, /Could not normalize/);
  assert.match(markup, /Part of this session couldn&#x27;t be read/);
  assert.match(markup, /class="trj-activity-title">Thought for 1s<\/span>/);
});

test("empty trajectories show only the empty-records placeholder", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory: {
        id: "empty-session",
        source: "claude-code",
        records: [{ role: "meta", source: "claude-code" }],
        diagnostics: [],
        syncError:
          "Transcript did not contain any normalizable assistant records.",
      },
    }),
  );

  assert.match(markup, /This trajectory has no renderable records\./);
  assert.doesNotMatch(
    markup,
    /Transcript did not contain any normalizable assistant records\./,
  );
});

test("user message markers collapse without mounting hidden payloads or images", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory: {
        id: "marker-session",
        source: "claude-code",
        records: [
          {
            role: "user",
            content: [
              "Review [Image: source: /private/cache/paste.png].",
              "",
              "<system-reminder>",
              "Hidden instruction body.",
              "</system-reminder>",
              "",
              "Keep this visible.",
            ].join("\n"),
            timestamp: "2026-07-27T00:00:00.000Z",
          },
        ],
        diagnostics: [],
      },
    }),
  );

  assert.match(markup, /class="trj-image-marker">\[Image\]<\/span>/);
  assert.match(markup, /&lt;system-reminder&gt;/);
  assert.match(markup, /Keep this visible\./);
  assert.doesNotMatch(markup, /\/private\/cache\/paste\.png/);
  assert.doesNotMatch(markup, /Hidden instruction body\./);
  assert.doesNotMatch(markup, /<img/);
});

test("requested virtualization does not mount the full timeline before its scroll ref", () => {
  const markup = renderToStaticMarkup(
    createElement(TrajectoryRenderer, {
      trajectory,
      scrollElement: null,
    }),
  );

  assert.match(markup, /class="trj-timeline is-virtualized"/);
  assert.doesNotMatch(markup, /<details class="trj-activity/);
  assert.doesNotMatch(markup, /reasoning body that should start unmounted/);
  assert.doesNotMatch(markup, /result body that should start unmounted/);
});
