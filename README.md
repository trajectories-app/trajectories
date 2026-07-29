# Trajectories

Trajectories is a desktop application for browsing and searching
coding-agent sessions across different harnesses. It uses
[`@letta-ai/trajectory`](https://github.com/letta-ai/trajectory),
to find them across stores, normalizes them into Trajectory v1
traces, and presents them in an Apple-style library.

The app supports every source in `@letta-ai/trajectory`:

| Agent        | Source        | Default local store  |
| ------------ | ------------- | -------------------- |
| Claude Code  | `claude-code` | `~/.claude/projects` |
| Codex        | `codex`       | `~/.codex/sessions`  |
| Letta Code   | `letta-code`  | `~/.letta/transcripts` |
| Deep Agents  | `deepagents`  | `~/.deepagents/sessions.db` |
| Hermes Agent | `hermes`      | `~/.hermes/state.db` |
| OpenClaw     | `openclaw`    | `$OPENCLAW_STATE_DIR` or `~/.openclaw` |
| OpenHands    | `openhands`   | `~/.openhands/sessions` |
| pi.dev       | `pi`          | `$PI_CODING_AGENT_DIR` or `~/.pi/agent` |

## Developing

Requirements: Node.js 22.5+, npm, Xcode command line tools.

```sh
npm install
npm test
npm run test:rust
npm run build
npm run dev:tauri
```

The Node worker is bundled into `src-tauri/resources` by `npm run build:worker`,
which runs automatically before web and Tauri builds.

To build only the frontend without packaging the desktop application:

```sh
npm run build:frontend
```

For browser-only interface work, use the built-in demo:

```sh
npm run dev
open 'http://127.0.0.1:1420/?demo=1'
```

## Current limitations

- The desktop bundle uses a pinned Node.js runtime for trajectory discovery.
  This takes about 110MB. It might make sense to replace it with native/wasm
  compilation via Porffor, scriptc, or perry, once enough Node-like bindings
  are available.
- The first refresh indexes every local session. This is slow, but didn't
  seem to freeze my system, but maybe it will cause issues on yours?
- Later refreshes only process new or modified sessions. We have not done
  enough testing to understand the performance properties on systems with
  lots of trajectories yet.
- Source roots use Trajectory's defaults and environment-variable overrides.
  The UI does not yet expose custom root selection.
- Deep Agents normalization depends on the Python packages used to decode its
  LangGraph checkpoint.

## Synchronization

For each coding agent sync:

1. Rust locates Node.js and starts the bundled `trajectory-worker.mjs`.
2. The worker uses Trajectory's own `listTrajectories` and normalization APIs.
3. File-backed sources are read directly. Hermes rows are exported read-only
   from SQLite, OpenHands event files are assembled, and Deep Agents uses
   `normalizeCheckpoint`.
4. Rust validates the worker stream and commits each completed source refresh
   atomically to SQLite.
5. Session summaries and a full-text index load eagerly; normalized records load
   from `library.sqlite` only when a session is selected.

The packaged application includes Node.js 22. Development also uses the pinned
runtime installed through npm because Trajectory uses the built-in
`node:sqlite` API for SQLite-backed source discovery.

Refreshes use listing fingerprints to skip unchanged transcripts, and
search runs against an on-disk full-text index rather than rebuilding
transcript strings in the UI. One source failing doesn't block others.

## Subagent sessions

Claude Code stores each subagent transcript beside its parent session
(`<session>/subagents/agent-*.jsonl` with a `.meta.json` sidecar). The worker
links these to the session that spawned them, and the app presents the
relationship end to end: agents nest beneath their spawner in the session
list behind a collapse toggle — recursively, since agents can spawn agents of
their own (the sidecar's `parentAgentId` names the true spawner) — the parent
transcript's Task calls and follow-up SendMessage calls link to each agent's
transcript, and an agent's transcript links back to its spawner —
scrolled to and highlighting the exact call that launched it. Agents whose
parent is missing or filtered out fall back to ordinary rows, and searching
flattens the hierarchy so a match can never hide inside a collapsed group.

Workflow runs (`subagents/workflows/<runId>/`) keep their structure: a run's
agents stay contiguous behind a labeled divider inside the parent's agent
group, the Workflow launch in the parent transcript summarizes by the
workflow's name and opens the run's agents, and returning from a workflow
agent highlights the launching call.

## Hiding projects

The library options menu (and the command palette) can hide the selected
session's project. Hiding filters every session whose working directory sits
at or beneath the hidden path — worktrees and nested checkouts included —
from all lists, counts, and the palette. Hidden projects are managed from
the same menu: a "Show hidden projects" toggle reveals them temporarily, and
each entry can be unhidden. The filter lives in the app's own storage; no
agent store is modified.

## Architecture

```text
native agent stores
       │
       ▼
@letta-ai/trajectory worker (Node)
       │ normalized records + diagnostics
       ▼
Tauri Rust cache/commands
       │ IPC
       ▼
React library UI ──► @trajectories/renderer
```

A browser-safe `@trajectories/renderer` module can be found in
`packages/trajectory-renderer` and is planned to be a future export.

## License

MIT (C) 2026
