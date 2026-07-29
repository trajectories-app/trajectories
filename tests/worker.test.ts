import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  SUPPORTED_SOURCES,
  assembleOpenHandsEvents,
  deepAgentsDependenciesAvailable,
  deriveTitle,
  normalizeListing,
  streamSource,
  subagentLink,
} from "../scripts/trajectory-worker.mjs";

test("worker catalog covers every Trajectory listing source", () => {
  assert.deepEqual(SUPPORTED_SOURCES, [
    "claude-code",
    "codex",
    "deepagents",
    "hermes",
    "letta-code",
    "openclaw",
    "openhands",
    "pi",
  ]);
});

test("treats an unavailable Python interpreter as missing Deep Agents dependencies", () => {
  assert.equal(
    deepAgentsDependenciesAvailable("/missing/trajectories-python"),
    false,
  );
});

test("normalizes a listed Codex rollout and derives its title", async () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-codex-"));
  const path = join(root, "rollout.jsonl");
  writeFileSync(
    path,
    [
      {
        timestamp: "2026-07-27T00:00:00.000Z",
        type: "session_meta",
        payload: { id: "session-1", cwd: "/workspace", git: { branch: "main" } },
      },
      {
        timestamp: "2026-07-27T00:00:01.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Build the trajectory viewer" }],
        },
      },
      {
        timestamp: "2026-07-27T00:00:02.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "Done." }],
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );

  try {
    const trajectory = await normalizeListing("codex", {
      id: "rollout",
      path,
    });
    assert.equal(trajectory.title, "Build the trajectory viewer");
    assert.equal(trajectory.records[0].role, "meta");
    assert.equal(trajectory.records[0].source, "codex");
    assert.equal(trajectory.records.at(-1)?.role, "assistant");
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("links Claude Code subagent transcripts to their spawning session", async () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-subagents-"));
  const subagentsDir = join(
    root,
    "projects",
    "-Users-example-code",
    "parent-session-uuid",
    "subagents",
  );
  mkdirSync(subagentsDir, { recursive: true });
  const path = join(subagentsDir, "agent-abc123.jsonl");
  writeFileSync(
    path,
    [
      {
        type: "user",
        isSidechain: true,
        agentId: "abc123",
        sessionId: "parent-session-uuid",
        uuid: "u1",
        timestamp: "2026-07-27T00:00:00.000Z",
        cwd: "/Users/example/code",
        message: { role: "user", content: "Audit the cache layer" },
      },
      {
        type: "assistant",
        isSidechain: true,
        agentId: "abc123",
        parentUuid: "u1",
        uuid: "a1",
        timestamp: "2026-07-27T00:00:05.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Audit complete." }],
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );
  writeFileSync(
    join(subagentsDir, "agent-abc123.meta.json"),
    JSON.stringify({
      agentType: "Explore",
      description: "Audit the cache layer",
      toolUseId: "toolu_01",
      spawnDepth: 1,
    }),
  );

  try {
    const trajectory = await normalizeListing("claude-code", {
      id: "abc123",
      path,
    });
    assert.deepEqual(trajectory.agent, {
      parentId: "parent-session-uuid",
      agentType: "Explore",
      description: "Audit the cache layer",
      toolUseId: "toolu_01",
    });
    // The launch description names the agent better than its injected prompt.
    assert.equal(trajectory.title, "Audit the cache layer");
    assert.equal(trajectory.records.at(-1)?.role, "assistant");

    // Agents spawned by other agents name their true spawner, which wins
    // over the path-derived session id.
    writeFileSync(
      join(subagentsDir, "agent-abc123.meta.json"),
      JSON.stringify({
        agentType: "Explore",
        toolUseId: "toolu_02",
        parentAgentId: "a999spawner",
        spawnDepth: 2,
      }),
    );
    const nested = await normalizeListing("claude-code", {
      id: "abc123",
      path,
    });
    assert.deepEqual(nested.agent, {
      parentId: "a999spawner",
      agentType: "Explore",
      toolUseId: "toolu_02",
    });

    // A missing sidecar still links the agent to its parent by path.
    rmSync(join(subagentsDir, "agent-abc123.meta.json"));
    const bare = await normalizeListing("claude-code", { id: "abc123", path });
    assert.deepEqual(bare.agent, { parentId: "parent-session-uuid" });
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("only agent transcripts under subagents/ get an agent link", () => {
  assert.equal(
    subagentLink("claude-code", {
      id: "session",
      path: "/store/projects/proj/session.jsonl",
    }),
    undefined,
  );
  assert.equal(
    subagentLink("claude-code", {
      id: "journal",
      path: "/store/projects/proj/session/subagents/journal.jsonl",
    }),
    undefined,
  );
  assert.equal(
    subagentLink("codex", {
      id: "x",
      path: "/store/session/subagents/agent-x.jsonl",
    }),
    undefined,
  );
  // Workflow-run agents carry the run id from their extra path segment.
  assert.deepEqual(
    subagentLink("claude-code", {
      id: "x",
      path: "/store/projects/proj/session-1/subagents/workflows/wf_run-1/agent-x.jsonl",
    }),
    { parentId: "session-1", workflowRunId: "wf_run-1" },
  );
});

test("title derivation skips injected context and leading image markers", () => {
  const timestamp = "2026-07-27T00:00:00.000Z";
  assert.equal(
    deriveTitle(
      [
        {
          role: "user",
          content: [
            "# AGENTS.md instructions for /workspace",
            "",
            "<INSTRUCTIONS>",
            "Generated repository guidance.",
            "</INSTRUCTIONS>",
          ].join("\n"),
          timestamp,
        },
        {
          role: "user",
          content:
            "<environment_context><cwd>/workspace</cwd></environment_context>",
          timestamp,
        },
        {
          role: "user",
          content:
            '[Image #1]\n<image name=[Image] path="/tmp/paste.png">\n</image>\nBuild the trajectory viewer',
          timestamp,
        },
      ],
      "fallback",
    ),
    "Build the trajectory viewer",
  );

  assert.equal(
    deriveTitle(
      [
        {
          role: "user",
          content: [
            "# AGENTS.md instructions for /workspace",
            "",
            "<INSTRUCTIONS>Generated guidance.</INSTRUCTIONS>",
            "",
            "Review the actual request",
          ].join("\n"),
          timestamp,
        },
      ],
      "fallback",
    ),
    "Review the actual request",
  );
});

test("assembles nested OpenHands JSON and JSONL events in timestamp order", () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-openhands-"));
  mkdirSync(join(root, "events"));
  writeFileSync(
    join(root, "events", "later.json"),
    JSON.stringify({
      id: "2",
      timestamp: "2026-07-27T00:00:02.000Z",
      kind: "MessageEvent",
    }),
  );
  writeFileSync(
    join(root, "events.jsonl"),
    `${JSON.stringify({
      id: "1",
      timestamp: "2026-07-27T00:00:01.000Z",
      kind: "MessageEvent",
    })}\n${JSON.stringify({
      id: "2",
      timestamp: "2026-07-27T00:00:02.000Z",
      kind: "MessageEvent",
    })}\n`,
  );

  try {
    assert.deepEqual(
      assembleOpenHandsEvents(root).map((event) => event.id),
      ["1", "2"],
    );
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("keeps OpenHands events that use numeric ids", () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-openhands-ids-"));
  writeFileSync(
    join(root, "events.json"),
    JSON.stringify([
      { id: 0, timestamp: "2026-07-27T00:00:01.000Z", kind: "MessageEvent" },
      { id: 1, timestamp: "2026-07-27T00:00:02.000Z", kind: "MessageEvent" },
      { id: "1", timestamp: "2026-07-27T00:00:02.000Z", kind: "MessageEvent" },
      { timestamp: "2026-07-27T00:00:03.000Z", kind: "MessageEvent" },
    ]),
  );

  try {
    assert.deepEqual(
      assembleOpenHandsEvents(root).map((event) => event.id),
      [0, 1],
    );
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("exports and normalizes Hermes SQLite session metadata", async () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-hermes-"));
  const path = join(root, "state.db");
  const database = new DatabaseSync(path);
  database.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      title TEXT,
      model TEXT,
      cwd TEXT,
      started_at REAL
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT,
      role TEXT,
      content TEXT,
      timestamp REAL,
      active INTEGER
    );
  `);
  database
    .prepare(
      "INSERT INTO sessions (id, title, model, cwd, started_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run("h1", "Hermes task", "hermes-model", "/hermes/work", 1_785_110_400);
  const insert = database.prepare(
    "INSERT INTO messages (session_id, role, content, timestamp, active) VALUES (?, ?, ?, ?, 1)",
  );
  insert.run("h1", "user", "Inspect the SQLite session", 1_785_110_401);
  insert.run("h1", "assistant", "Session inspected.", 1_785_110_402);
  database.close();

  try {
    const trajectory = await normalizeListing("hermes", {
      id: "h1",
      path,
      title: "Hermes task",
    });
    assert.equal(trajectory.title, "Hermes task");
    assert.equal(trajectory.records[0].role, "meta");
    assert.equal(trajectory.records[0].cwd, "/hermes/work");
    assert.equal(trajectory.records[0].model, "hermes-model");
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("normalizes an assembled OpenHands event directory", async () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-openhands-normalize-"));
  writeFileSync(
    join(root, "events.json"),
    JSON.stringify([
      {
        id: "m1",
        timestamp: "2026-07-27T00:00:01.000Z",
        kind: "MessageEvent",
        source: "user",
        llm_message: {
          content: [{ type: "text", text: "Review the OpenHands run" }],
        },
      },
      {
        id: "m2",
        timestamp: "2026-07-27T00:00:02.000Z",
        kind: "MessageEvent",
        source: "agent",
        llm_message: { content: [{ type: "text", text: "Reviewed." }] },
      },
    ]),
  );

  try {
    const trajectory = await normalizeListing("openhands", {
      id: "oh1",
      path: root,
    });
    assert.equal(trajectory.title, "Review the OpenHands run");
    assert.equal(trajectory.records.at(-1)?.role, "assistant");
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("streams only changed trajectories and reports discovery failures as incomplete", async () => {
  const listing = {
    id: "unchanged",
    path: "/tmp/unchanged.jsonl",
    updatedAt: "2026-07-27T00:00:00.000Z",
    sizeBytes: 12,
  };
  const fingerprint = JSON.stringify([
    7,
    listing.path,
    listing.updatedAt,
    listing.sizeBytes,
  ]);
  const events: Array<Record<string, unknown>> = [];
  let normalizationCalls = 0;
  const footer = await streamSource(
    "codex",
    undefined,
    new Map([[listing.id, fingerprint]]),
    async (event) => {
      events.push(event);
    },
    {
      discover: async () => [listing],
      normalize: async () => {
        normalizationCalls += 1;
        throw new Error("unchanged trajectories should not normalize");
      },
    },
  );
  assert.equal(normalizationCalls, 0);
  assert.equal(events[0]?.kind, "unchanged");
  assert.equal(footer.complete, true);

  const failedEvents: Array<Record<string, unknown>> = [];
  const failed = await streamSource(
    "codex",
    undefined,
    new Map(),
    async (event) => {
      failedEvents.push(event);
    },
    {
      discover: async () => {
        throw new Error("store unavailable");
      },
    },
  );
  assert.equal(failed.complete, false);
  assert.equal(failed.error, "store unavailable");
  assert.equal(failedEvents.length, 1);
});

test("skips Deep Agents discovery when Python dependencies are unavailable", async () => {
  const events: Array<Record<string, unknown>> = [];
  let discoveryCalls = 0;
  let normalizationCalls = 0;
  const footer = await streamSource(
    "deepagents",
    undefined,
    new Map(),
    async (event) => {
      events.push(event);
    },
    {
      deepAgentsDependenciesAvailable: () => false,
      discover: async () => {
        discoveryCalls += 1;
        return [{ id: "checkpoint-1", path: "/tmp/sessions.db" }];
      },
      normalize: async () => {
        normalizationCalls += 1;
        throw new Error("Deep Agents normalization should be skipped");
      },
    },
  );

  assert.equal(discoveryCalls, 0);
  assert.equal(normalizationCalls, 0);
  assert.deepEqual(events, [footer]);
  // The footer must stay incomplete so cached Deep Agents sessions survive a
  // launch where the Python dependencies are missing.
  assert.equal(footer.complete, false);
  assert.equal(footer.error, undefined);
});
