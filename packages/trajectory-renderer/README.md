# `@trajectories/renderer`

A browser-safe React renderer for the normalized record format emitted by
`@letta-ai/trajectory`.

- Markdown assistant/user messages with oversized-content guardrails.
- Expandable reasoning disclosures ("Thought for 12s") with durations
  derived from record timestamps.
- Tool calls paired to results by stable call ID and summarized verb-first
  ("Read src/App.tsx · 62 lines"), with consecutive calls clustering into a
  single activity row ("Read 3 files, ran 1 command").
- Edit-style calls preview as inline diffs; long results clamp behind a
  "Show n more lines" fold.
- A sticky prompt bar with per-turn navigation (⌥↑/⌥↓) for long virtualized
  sessions.
- Closed activity, diagnostic, and raw-data disclosures defer their bodies
  until opened, keeping large trajectories compact and inexpensive to mount.
- Stable timeline keys and graceful rendering of unmatched tool results.

Extensions for Trajectory data:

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

By default the renderer ships its full chrome: the metadata overview card,
normalization diagnostics, and raw-record disclosures. Hosts that present
those elsewhere (Trajectories keeps them in its ⌘I Inspector) can pass
`chrome="minimal"` to render only the conversation.

The module is browser-only. Session discovery and normalization remain the
host application's responsibility because the Letta package uses Node
filesystem and SQLite APIs.

## Using

Others can import the package's `TrajectoryMarkdown`, disclosure
components, or whole `TrajectoryRenderer` incrementally.

## License

MIT (C) 2026
