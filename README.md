# Trajectories

Trajectories is a desktop application for browsing and searching
coding-agent sessions across harnesses. It uses
[`@letta-ai/trajectory`](https://github.com/letta-ai/trajectory),
to find them across stores, normalizes them into Trajectory v1
traces, and presents them in an Apple-style library.

The app supports every source in `@letta-ai/trajectory` 0.2.1:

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

Requirements:

- Node.js 22.5+
- npm
- Rust and the Tauri 2 platform prerequisites
- Python/LangGraph only for reading Deep Agents checkpoints

```sh
npm install
npm test
npm run test:rust
npm run build
npm run dev:tauri
```

The Node worker is bundled into `src-tauri/resources` by `npm run build:worker`,
which runs automatically before web and Tauri builds.

To build only the frontend, without packaging the desktop application:

```sh
npm run build:frontend
```

For browser-only interface work, start Vite and use the built-in demo library:

```sh
npm run dev
open 'http://127.0.0.1:1420/?demo=1'
```

## Current limitations

- The desktop bundle includes a pinned Node.js runtime for trajectory discovery;
  a system Node installation is only required for development.
- The first refresh indexes every local session. Later refreshes reuse unchanged
  normalized trajectories and only process new or modified sessions.
- Source roots currently follow Trajectory's defaults and environment-variable
  overrides. The UI does not yet expose custom root selection.
- Deep Agents normalization depends on the Python packages used to decode its
  LangGraph checkpoint.

## Synchronization

Synchronization is read-only, and uses Node.js:

1. Rust locates Node.js and starts the bundled `trajectory-worker.mjs`.
2. The worker uses Trajectory's own `listTrajectories` and normalization APIs.
3. File-backed sources are read directly. Hermes rows are exported read-only
   from SQLite, OpenHands event files are assembled, and Deep Agents uses
   `normalizeCheckpoint`.
4. Rust validates the worker stream and commits each completed source refresh
   atomically to SQLite.
5. Session summaries and a full-text index load eagerly; normalized records load
   from `library.sqlite` only when a session is selected.

The packaged application includes Node.js 22. Development uses the pinned
runtime installed through npm because Trajectory uses the built-in
`node:sqlite` API for SQLite-backed source discovery.

Trajectories refreshes all sources in the background on launch. Refreshes use
listing fingerprints to skip unchanged transcripts, and search runs against an
on-disk full-text index rather than rebuilding transcript strings in the UI.
A failure in one source doesn't block others.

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
