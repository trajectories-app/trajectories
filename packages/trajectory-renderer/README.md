# `@trajectories/renderer`

A browser-safe React renderer for the normalized record format emitted by
`@letta-ai/trajectory`.

## Why this package exists

QMux already has a strong transcript reading model: user prompts remain
visually distinct, assistant prose reads as a document, and reasoning/tool
activity stays compact until the reader asks for detail. This package extracts
that presentation boundary into a smaller module that does not know about QMux
panes, agents, queues, forks, research threads, terminal state, or Tauri.

The implementation is purpose-built around Trajectory v1 rather than copied as
a dependency on QMux internals. It retains the reusable ideas and naming
conventions:

- Markdown assistant/user messages with oversized-content guardrails.
- Expandable reasoning disclosures.
- Tool calls paired to results by stable call ID, with compact summaries and
  expandable input/result payloads.
- Closed activity, diagnostic, and raw-data disclosures defer their bodies
  until opened, keeping large trajectories compact and inexpensive to mount.
- Stable timeline keys and graceful rendering of unmatched tool results.

It extends the QMux session view for Trajectory data:

- Leading `meta` fields: source, model, working directory, and Git branch.
- Native listing provenance: session ID, path, modification time, and byte size.
- Aggregate message/reasoning/tool counts and session duration.
- Recoverable normalization diagnostics.
- Per-session sync errors and the complete raw normalized record array.
- Source-neutral structural types so new Trajectory adapters remain renderable.

## Usage

```tsx
import {
  TrajectoryRenderer,
  type RenderableTrajectory,
} from "@trajectories/renderer";
import "@trajectories/renderer/styles.css";

export function Session({
  trajectory,
  scrollElement,
}: {
  trajectory: RenderableTrajectory;
  scrollElement: HTMLElement | null;
}) {
  return (
    <TrajectoryRenderer
      trajectory={trajectory}
      assistantLabel="Claude Code"
      scrollElement={scrollElement}
    />
  );
}
```

Pass the host pane’s scroll element to `scrollElement` to virtualize long
timelines with dynamic row measurement. Without it, the renderer keeps its
non-virtualized document-flow fallback for embeds that do not own a constrained
scroll viewport.

The module is browser-only. Session discovery and normalization remain the
host application's responsibility because the Letta package uses Node
filesystem and SQLite APIs.

## Future QMux adoption

QMux can import the package's `TrajectoryMarkdown`, disclosure components, or
whole `TrajectoryRenderer` incrementally. A practical migration is:

1. Map QMux `Turn[]` to `TrajectoryRecord[]` at its existing adapter boundary.
2. Replace QMux's Markdown component with `TrajectoryMarkdown` and compare
   rendering fixtures.
3. Adopt `buildTrajectoryTimeline` for paired tools/reasoning after preserving
   QMux-only statuses, participants, and fork anchors as host extensions.
4. Move shared visual tokens into CSS custom properties supplied by QMux.

The package intentionally does not yet model QMux-only streaming state,
superseded/interrupted turns, message menus, tagged instructions, diagram/math
plugins, or fork actions. Those remain explicit integration work rather than
silent behavior loss.
