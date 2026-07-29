import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  SUPPORTED_SOURCES,
  assembleOpenHandsEvents,
  claudeCodeAgentContext,
  deepAgentsDependenciesAvailable,
  deriveTitle,
  normalizeListing,
  streamSource,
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

test("links a Claude Code subagent transcript to its spawning session", async () => {
  const root = mkdtempSync(join(tmpdir(), "trajectories-claude-subagent-"));
  const subagents = join(root, "parent-session", "subagents");
  mkdirSync(subagents, { recursive: true });
  const path = join(subagents, "agent-abc123.jsonl");
  writeFileSync(
    path,
    [
      {
        type: "user",
        message: { role: "user", content: "Survey the repository layout" },
        timestamp: "2026-07-27T00:00:00.000Z",
        sessionId: "parent-session",
        agentId: "abc123",
        isSidechain: true,
        uuid: "u1",
      },
      {
        type: "assistant",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Survey complete." }],
        },
        timestamp: "2026-07-27T00:00:01.000Z",
        sessionId: "parent-session",
        agentId: "abc123",
        isSidechain: true,
        uuid: "u2",
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );
  writeFileSync(
    join(subagents, "agent-abc123.meta.json"),
    JSON.stringify({
      agentType: "Explore",
      description: "Survey repository layout",
      toolUseId: "toolu_1",
      spawnDepth: 1,
    }),
  );

  try {
    const trajectory = await normalizeListing("claude-code", {
      id: "abc123",
      path,
    });
    assert.equal(trajectory.parentId, "parent-session");
    assert.equal(trajectory.agentType, "Explore");
    assert.equal(trajectory.agentDescription, "Survey repository layout");
    assert.equal(trajectory.spawnDepth, 1);
    assert.equal(trajectory.toolUseId, "toolu_1");
    assert.equal(trajectory.title, "Survey the repository layout");
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("subagent context tolerates a missing sidecar and ignores ordinary sessions", () => {
  assert.deepEqual(
    claudeCodeAgentContext(
      "/store/project/parent-session/subagents/agent-def456.jsonl",
    ),
    { parentId: "parent-session" },
  );
  assert.deepEqual(
    claudeCodeAgentContext(
      "/store/project/parent-session/subagents/workflows/run-1/agent-def456.jsonl",
    ),
    { parentId: "parent-session" },
  );
  assert.equal(
    claudeCodeAgentContext("/store/project/plain-session.jsonl"),
    undefined,
  );
  assert.equal(claudeCodeAgentContext(undefined), undefined);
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
    6,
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
