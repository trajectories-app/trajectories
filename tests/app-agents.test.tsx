import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySummary,
} from "../src/types";

function agentSummary(
  id: string,
  title: string,
  updatedAt: string,
  agent: NonNullable<TrajectorySummary["agent"]>,
): TrajectorySummary {
  return {
    id,
    source: "claude-code",
    path: `/tmp/parent/subagents/agent-${id}.jsonl`,
    title,
    updatedAt,
    model: "claude-test",
    cwd: "/workspace",
    agent,
  };
}

const parent: TrajectorySummary = {
  id: "parent",
  source: "claude-code",
  path: "/tmp/parent.jsonl",
  title: "Parent session task",
  updatedAt: "2026-07-27T12:00:00.000Z",
  model: "claude-test",
  cwd: "/workspace",
};
const agentOne = agentSummary(
  "agent-1",
  "Audit the worker",
  "2026-07-27T11:10:00.000Z",
  {
    parentId: "parent",
    agentType: "Explore",
    description: "Audit the worker",
    toolUseId: "toolu_1",
  },
);
const agentTwo = agentSummary(
  "agent-2",
  "Plan the refactor",
  "2026-07-27T11:40:00.000Z",
  {
    parentId: "parent",
    agentType: "Plan",
    description: "Plan the refactor",
    toolUseId: "toolu_2",
  },
);
// Spawned by agent-1 itself (spawnDepth 2): parentId names the agent.
const deepAgent = agentSummary(
  "agent-deep",
  "Deep dive follow-up",
  "2026-07-27T11:20:00.000Z",
  {
    parentId: "agent-1",
    agentType: "Explore",
    description: "Deep dive follow-up",
    toolUseId: "toolu_sub",
  },
);
const workflowAgentOne = agentSummary(
  "agent-w1",
  "Fan-out search one",
  "2026-07-27T11:50:00.000Z",
  {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_run1",
  },
);
const workflowAgentTwo = agentSummary(
  "agent-w2",
  "Fan-out search two",
  "2026-07-27T11:55:00.000Z",
  {
    parentId: "parent",
    agentType: "workflow-subagent",
    workflowRunId: "wf_run1",
  },
);
const orphanAgent = agentSummary(
  "agent-orphan",
  "Orphan agent task",
  "2026-07-27T10:00:00.000Z",
  { parentId: "deleted-session", agentType: "Explore" },
);
const plain: TrajectorySummary = {
  id: "other",
  source: "claude-code",
  path: "/tmp/other.jsonl",
  title: "Ordinary session",
  updatedAt: "2026-07-27T09:00:00.000Z",
  model: "claude-test",
  cwd: "/workspace",
};

function detail(summary: TrajectorySummary): StoredTrajectory {
  if (summary.id === parent.id) {
    return {
      ...summary,
      diagnostics: [],
      records: [
        { role: "meta", source: "claude-code", cwd: "/workspace" },
        {
          role: "user",
          content: "Fan the work out to agents.",
          timestamp: "2026-07-27T11:00:00.000Z",
        },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "toolu_1",
              name: "Task",
              args: '{"description":"Audit the worker"}',
            },
            {
              id: "toolu_2",
              name: "Task",
              args: '{"description":"Plan the refactor"}',
            },
          ],
          timestamp: "2026-07-27T11:05:00.000Z",
        },
        {
          role: "tool",
          tool_call_id: "toolu_1",
          content: "Worker audit report.",
          timestamp: "2026-07-27T11:10:00.000Z",
        },
        {
          role: "tool",
          tool_call_id: "toolu_2",
          content: "Refactor plan.",
          timestamp: "2026-07-27T11:40:00.000Z",
        },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "toolu_3",
              name: "SendMessage",
              args: '{"to":"agent-1","summary":"Follow up on the audit","message":"Dig into the cache too."}',
            },
          ],
          timestamp: "2026-07-27T11:45:00.000Z",
        },
        {
          role: "tool",
          tool_call_id: "toolu_3",
          content: "Follow-up delivered.",
          timestamp: "2026-07-27T11:50:00.000Z",
        },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "toolu_wf",
              name: "Workflow",
              args: '{"name":"deep-research","args":"map the cache"}',
            },
          ],
          timestamp: "2026-07-27T11:48:00.000Z",
        },
        {
          role: "tool",
          tool_call_id: "toolu_wf",
          content:
            "Workflow launched in background. Task ID: t1\nTranscript dir: /tmp/parent/subagents/workflows/wf_run1",
          timestamp: "2026-07-27T11:49:00.000Z",
        },
        {
          role: "assistant",
          content: "Both agents reported back.",
          timestamp: "2026-07-27T12:00:00.000Z",
        },
      ],
    };
  }
  if (summary.id === agentOne.id) {
    return {
      ...summary,
      diagnostics: [],
      records: [
        { role: "meta", source: "claude-code", cwd: "/workspace" },
        {
          role: "user",
          content: "Audit the worker instructions.",
          timestamp: "2026-07-27T11:10:00.000Z",
        },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "toolu_sub",
              name: "Task",
              args: '{"description":"Deep dive follow-up"}',
            },
          ],
          timestamp: "2026-07-27T11:15:00.000Z",
        },
        {
          role: "tool",
          tool_call_id: "toolu_sub",
          content: "Deep dive report.",
          timestamp: "2026-07-27T11:20:00.000Z",
        },
        {
          role: "assistant",
          content: "Audit complete.",
          timestamp: "2026-07-27T11:25:00.000Z",
        },
      ],
    };
  }
  return {
    ...summary,
    diagnostics: [],
    records: [
      { role: "meta", source: "claude-code", cwd: "/workspace" },
      {
        role: "user",
        content: `${summary.title} instructions.`,
        timestamp: summary.updatedAt ?? "2026-07-27T11:00:00.000Z",
      },
      {
        role: "assistant",
        content: "Done.",
        timestamp: summary.updatedAt ?? "2026-07-27T11:30:00.000Z",
      },
    ],
  };
}

test("agent sessions nest, link, and navigate between parent and child", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body><div id='root'></div></body></html>",
    { url: "http://127.0.0.1:1420/", pretendToBeVisual: true },
  );
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: target.getBoundingClientRect(),
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  Object.defineProperty(dom.window, "ResizeObserver", {
    configurable: true,
    value: globalThis.ResizeObserver,
  });
  const clipboardWrites: string[] = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        clipboardWrites.push(text);
      },
    },
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value() {},
  });
  for (const property of ["clientHeight", "offsetHeight"]) {
    Object.defineProperty(dom.window.HTMLElement.prototype, property, {
      configurable: true,
      get: () => 600,
    });
  }
  for (const property of ["clientWidth", "offsetWidth"]) {
    Object.defineProperty(dom.window.HTMLElement.prototype, property, {
      configurable: true,
      get: () => 800,
    });
  }
  Object.defineProperty(
    dom.window.HTMLElement.prototype,
    "getBoundingClientRect",
    {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        top: 0,
        right: 800,
        bottom: 600,
        left: 0,
        width: 800,
        height: 600,
        toJSON: () => ({}),
      }),
    },
  );

  const summaries = [
    parent,
    agentOne,
    agentTwo,
    deepAgent,
    workflowAgentOne,
    workflowAgentTwo,
    orphanAgent,
    plain,
  ];
  const claudeLibrary: SourceLibrary = {
    source: "claude-code",
    trajectories: summaries,
    syncedAt: "2026-07-27T12:00:00.000Z",
    complete: true,
  };
  const library: LibraryState = {
    version: 2,
    firstLaunch: false,
    sources: { "claude-code": claudeLibrary },
  };

  const [{ default: App }, { backend }, testing] = await Promise.all([
    import("../src/App"),
    import("../src/lib/backend"),
    import("@testing-library/react"),
  ]);
  backend.loadLibrary = async () => structuredClone(library);
  backend.loadTrajectory = async (_source, id) => {
    const summary = summaries.find((item) => item.id === id);
    return summary ? detail(summary) : null;
  };
  backend.searchTrajectories = async (_source, query) =>
    summaries
      .filter((item) =>
        JSON.stringify(item).toLowerCase().includes(query.toLowerCase()),
      )
      .map((item) => item.id);
  backend.loadOriginalTrajectory = async () => null;
  backend.originalTrajectoryAvailable = async () => false;
  backend.syncSource = async (source): Promise<SourceLibrary> =>
    source === "claude-code"
      ? structuredClone(claudeLibrary)
      : { source, trajectories: [], complete: true };

  const view = testing.render(<App />);
  try {
    await testing.screen.findByRole("heading", { name: parent.title });

    // Agents start collapsed beneath their parent: the parent advertises
    // them, the rows themselves stay out of the list.
    const parentRow = testing.screen.getByRole("button", {
      name: /^Parent session task/,
    });
    assert.match(
      parentRow.querySelector(".session-row-facts")?.textContent ?? "",
      /4 agents/,
    );
    assert.ok(parentRow.classList.contains("has-agents"));
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Audit the worker/ }),
      null,
    );

    // Orphaned agents (parent filtered out or deleted) stay visible as
    // ordinary rows, still labeled as agents.
    const orphanRow = testing.screen.getByRole("button", {
      name: /^Orphan agent task/,
    });
    assert.ok(!orphanRow.classList.contains("is-agent"));
    assert.match(
      orphanRow.querySelector(".session-agent-fact")?.textContent ?? "",
      /Explore/,
    );

    // The diary header counts only top-level sessions, and the source chip
    // counts only sessions a person started.
    assert.equal(
      dom.window.document.querySelector(".session-day-count")?.textContent,
      "3",
    );
    assert.equal(
      dom.window.document
        .querySelector(
          '.session-chip[title="Anthropic Claude Code JSONL sessions"]',
        )
        ?.querySelector(".session-chip-count")?.textContent,
      "2",
    );

    // The Inspector names the transcript file on disk — full path,
    // selectable and copyable.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Show the Inspector" }),
    );
    await testing.screen.findByText("Transcript file");
    assert.ok(testing.screen.getByText(parent.path!));
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Copy transcript file path",
      }),
    );
    await testing.screen.findByRole("button", {
      name: "Copied transcript file path",
    });
    assert.deepEqual(clipboardWrites, [parent.path]);
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Close inspector" }),
    );
    await testing.waitFor(() =>
      assert.equal(testing.screen.queryByText("Transcript file"), null),
    );

    // Expanding shows the agents indented, in launch order.
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Show 4 agent sessions of Parent session task",
      }),
    );
    const auditRow = await testing.screen.findByRole("button", {
      name: /^Audit the worker/,
    });
    const planRow = testing.screen.getByRole("button", {
      name: /^Plan the refactor/,
    });
    assert.ok(auditRow.classList.contains("is-agent"));
    assert.ok(planRow.classList.contains("is-agent"));
    assert.ok(
      auditRow
        .closest(".session-virtual-item")!
        .compareDocumentPosition(planRow.closest(".session-virtual-item")!) &
        dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );

    // Keyboard stepping walks into the expanded group.
    parentRow.focus();
    assert.equal(
      testing.fireEvent.keyDown(parentRow, { key: "ArrowDown" }),
      false,
    );
    await testing.screen.findByRole("heading", { name: "Audit the worker" });

    // Collapsing while an agent is selected hands the selection back to the
    // parent instead of hiding it.
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Hide 4 agent sessions of Parent session task",
      }),
    );
    await testing.screen.findByRole("heading", { name: parent.title });
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("button", { name: /^Audit the worker/ }),
        null,
      ),
    );

    // The parent transcript links every call that references an agent: the
    // spawning Task call and the follow-up SendMessage addressed to it. The
    // message row summarizes as an agent action rather than a generic tool.
    const openAuditButtons = await testing.screen.findAllByRole("button", {
      name: "Open agent session — Audit the worker",
    });
    assert.equal(openAuditButtons.length, 2);
    assert.ok(
      testing.screen.getByText("Messaged an agent — Follow up on the audit"),
    );
    // Opening via the follow-up message selects the agent (auto-expanding
    // its group), same as the spawning call.
    testing.fireEvent.click(openAuditButtons[1]);
    await testing.screen.findByRole("heading", { name: "Audit the worker" });
    assert.ok(
      testing.screen
        .getByRole("button", { name: /^Audit the worker/ })
        .classList.contains("is-agent"),
    );

    // The agent transcript points back to its parent, landing on the exact
    // call that spawned it.
    const backButton = testing.screen.getByRole("button", {
      name: "Parent session",
    });
    assert.match(backButton.title, /at the call that launched this agent/);
    testing.fireEvent.click(backButton);
    await testing.screen.findByRole("heading", { name: parent.title });
    await testing.waitFor(() => {
      const focused = dom.window.document.querySelector(".is-spawn-focus");
      assert.ok(focused, "the spawning tool call should be highlighted");
      assert.match(focused.textContent ?? "", /Audit the worker/);
    });

    // The Workflow call summarizes as an agent action, links to its run,
    // and the run's agents sit behind a labeled divider in the list.
    assert.ok(
      testing.screen.getByText("Ran a workflow — deep-research"),
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Open agent session — 2 workflow agents",
      }),
    );
    await testing.screen.findByRole("heading", { name: "Fan-out search one" });
    const workflowRow = testing.screen.getByRole("button", {
      name: /^Fan-out search one/,
    });
    assert.ok(workflowRow.classList.contains("is-agent"));
    assert.match(
      workflowRow.querySelector(".session-agent-fact")?.textContent ?? "",
      /Workflow agent/,
    );
    const runHeader = dom.window.document.querySelector(".session-run-header");
    assert.ok(runHeader, "the run divider should label the workflow agents");
    assert.match(runHeader.textContent ?? "", /Workflow/);
    assert.match(runHeader.textContent ?? "", /run1/);
    assert.equal(
      runHeader.querySelector(".session-day-count")?.textContent,
      "2",
    );

    // Returning from a workflow agent highlights the Workflow call even
    // though only the parent transcript knows which call launched the run.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Parent session" }),
    );
    await testing.screen.findByRole("heading", { name: parent.title });
    await testing.waitFor(() => {
      const focused = dom.window.document.querySelector(".is-spawn-focus");
      assert.ok(focused, "the workflow launch should be highlighted");
      assert.match(focused.textContent ?? "", /Ran a workflow/);
    });

    // Agents spawned by agents (spawnDepth 2) nest recursively: agent-1
    // advertises its own agent behind its own toggle, one level deeper.
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Show 4 agent sessions of Parent session task",
      }),
    );
    const spawnerRow = await testing.screen.findByRole("button", {
      name: /^Audit the worker/,
    });
    assert.match(
      spawnerRow.querySelector(".session-row-facts")?.textContent ?? "",
      /1 agent/,
    );
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Deep dive follow-up/ }),
      null,
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Show 1 agent session of Audit the worker",
      }),
    );
    const deepRow = await testing.screen.findByRole("button", {
      name: /^Deep dive follow-up/,
    });
    assert.ok(deepRow.classList.contains("is-agent"));
    assert.equal(
      deepRow
        .closest<HTMLElement>(".session-virtual-item")!
        .style.getPropertyValue("--agent-depth"),
      "2",
    );

    // Links work at depth: the spawner's transcript opens the deep agent,
    // and the deep agent's back button returns to the spawner — not the
    // session — highlighting the spawning call.
    testing.fireEvent.click(deepRow);
    await testing.screen.findByRole("heading", {
      name: "Deep dive follow-up",
    });
    const deepBack = testing.screen.getByRole("button", {
      name: "Parent session",
    });
    assert.match(deepBack.title, /Back to Audit the worker/);
    testing.fireEvent.click(deepBack);
    await testing.screen.findByRole("heading", { name: "Audit the worker" });
    await testing.waitFor(() => {
      const focused = dom.window.document.querySelector(".is-spawn-focus");
      assert.ok(focused, "the deep spawning call should be highlighted");
      assert.match(focused.textContent ?? "", /Deep dive follow-up/);
    });
    assert.ok(
      testing.screen.getByRole("button", {
        name: "Open agent session — Deep dive follow-up",
      }),
    );

    // Leave the tree as the earlier sections expect: parent selected,
    // group collapsed.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Parent session task/ }),
    );
    await testing.screen.findByRole("heading", { name: parent.title });
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Hide 4 agent sessions of Parent session task",
      }),
    );
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("button", { name: /^Audit the worker/ }),
        null,
      ),
    );

    // Searching flattens the hierarchy so matches never hide inside a
    // collapsed group; agents keep their labeling.
    const search = testing.screen.getByRole("searchbox", {
      name: "Search sessions",
    });
    testing.fireEvent.change(search, { target: { value: "toolu_1" } });
    const searchedAgent = await testing.screen.findByRole("button", {
      name: /^Audit the worker/,
    });
    assert.ok(!searchedAgent.classList.contains("is-agent"));
    assert.ok(searchedAgent.querySelector(".session-agent-fact"));
    testing.fireEvent.change(search, { target: { value: "" } });
    await testing.screen.findByRole("button", {
      name: /^Parent session task/,
    });

    // A starred agent pins with the other starred sessions instead of
    // nesting, and leaves its parent's count.
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Show 4 agent sessions of Parent session task",
      }),
    );
    testing.fireEvent.click(
      await testing.screen.findByRole("button", {
        name: "Star Plan the refactor",
      }),
    );
    await testing.screen.findByRole("button", {
      name: "Unstar Plan the refactor",
    });
    const starredRow = testing.screen.getByRole("button", {
      name: /^Plan the refactor/,
    });
    assert.ok(!starredRow.classList.contains("is-agent"));
    const firstRow = dom.window.document.querySelector(".session-row");
    assert.match(firstRow?.textContent ?? "", /^Plan the refactor/);
    assert.match(
      testing.screen
        .getByRole("button", { name: /^Parent session task/ })
        .querySelector(".session-row-facts")?.textContent ?? "",
      /3 agents/,
    );
  } finally {
    view.unmount();
    dom.window.close();
  }
});
