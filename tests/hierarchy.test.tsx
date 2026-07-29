import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySummary,
} from "../src/types";

function summary(id: string, title: string, updatedAt: string): TrajectorySummary {
  return {
    id,
    source: "claude-code",
    path: `/tmp/${id}.jsonl`,
    title,
    updatedAt,
    model: "claude-test",
    cwd: "/workspace",
  };
}

function detail(value: TrajectorySummary): StoredTrajectory {
  return {
    ...value,
    diagnostics: [],
    records: [
      { role: "meta", source: value.source, cwd: value.cwd, model: value.model },
      {
        role: "user",
        content: value.title ?? value.id,
        timestamp: value.updatedAt ?? "2026-07-27T00:00:00.000Z",
      },
      {
        role: "assistant",
        content: "Done.",
        timestamp: value.updatedAt ?? "2026-07-27T00:00:01.000Z",
      },
    ],
  };
}

test("nests agent sessions under their spawning session with fold-away disclosure", async () => {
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
  const trajectoryScrolls: Array<ScrollToOptions | number | undefined> = [];
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value(options?: ScrollToOptions | number) {
      if (
        this instanceof dom.window.HTMLElement &&
        this.classList.contains("trajectory-scroll")
      ) {
        trajectoryScrolls.push(options);
      }
    },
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

  const parent = summary("parent", "Refactor the adapter", "2026-07-27T03:00:00.000Z");
  const childEarly: TrajectorySummary = {
    ...summary("agent-early", "Survey the call sites in depth", "2026-07-27T01:00:00.000Z"),
    parentId: "parent",
    agentType: "Explore",
    agentDescription: "Map adapter call sites",
    spawnDepth: 1,
  };
  const childLate: TrajectorySummary = {
    ...summary("agent-late", "Review the refactor", "2026-07-27T02:00:00.000Z"),
    parentId: "parent",
    agentType: "code-reviewer",
    agentDescription: "Review adapter refactor",
    spawnDepth: 1,
    toolUseId: "toolu-review",
  };
  const orphan: TrajectorySummary = {
    ...summary("agent-orphan", "Orphaned agent transcript", "2026-07-26T12:00:00.000Z"),
    parentId: "missing-session",
    agentType: "Explore",
  };
  const fixtures = [parent, childLate, childEarly, orphan];
  const sourceLibrary: SourceLibrary = {
    source: "claude-code",
    trajectories: fixtures,
    syncedAt: "2026-07-27T04:00:00.000Z",
    complete: true,
  };
  const library: LibraryState = {
    version: 2,
    firstLaunch: false,
    sources: { "claude-code": sourceLibrary },
  };

  const [{ default: App }, { backend }, testing] = await Promise.all([
    import("../src/App"),
    import("../src/lib/backend"),
    import("@testing-library/react"),
  ]);
  backend.loadLibrary = async () => structuredClone(library);
  backend.loadTrajectory = async (_source, id) => {
    const trajectory = fixtures.find((item) => item.id === id);
    if (!trajectory) return null;
    const stored = detail(trajectory);
    if (id === parent.id) {
      // The parent transcript carries the Agent call that spawned childLate.
      stored.records = [
        ...stored.records,
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "toolu-review",
              name: "Agent",
              args: JSON.stringify({ description: "Review adapter refactor" }),
            },
          ],
          timestamp: "2026-07-27T02:30:00.000Z",
        },
        {
          role: "tool",
          tool_call_id: "toolu-review",
          content: "agent finished",
          timestamp: "2026-07-27T02:40:00.000Z",
        },
      ];
    }
    return stored;
  };
  backend.searchTrajectories = async () => [];
  backend.loadOriginalTrajectory = async () => null;
  backend.syncSource = async (source) =>
    source === "claude-code"
      ? structuredClone(sourceLibrary)
      : { source, trajectories: [], complete: true };

  const view = testing.render(<App />);
  try {
    await testing.screen.findByRole("heading", { name: parent.title });

    const rowTitles = () =>
      Array.from(
        dom.window.document.querySelectorAll<HTMLElement>(
          ".session-row .session-row-title",
        ),
      ).map((title) => title.textContent);
    // Children leave their own date positions and nest under the parent in
    // spawn order; the orphan (parent not present) stays a flat row.
    assert.deepEqual(rowTitles(), [
      parent.title,
      "Map adapter call sites",
      "Review adapter refactor",
      "Orphaned agent transcript",
    ]);

    const parentRow = testing.screen.getByRole("button", {
      name: /^Refactor the adapter/,
    });
    assert.equal(parentRow.getAttribute("aria-expanded"), "true");
    assert.match(
      parentRow.querySelector(".session-row-facts")?.textContent ?? "",
      /2 agents/,
    );

    const childRow = testing.screen.getByRole("button", {
      name: /^Map adapter call sites/,
    });
    assert.ok(childRow.classList.contains("is-agent-child"));
    assert.match(
      childRow.querySelector(".session-row-facts")?.textContent ?? "",
      /Explore/,
    );
    const orphanRow = testing.screen.getByRole("button", {
      name: /^Orphaned agent transcript/,
    });
    assert.ok(!orphanRow.classList.contains("is-agent-child"));

    // Nested agents share the parent's diary group instead of opening their
    // own date separators.
    assert.equal(
      dom.window.document.querySelectorAll(".session-day-header").length,
      2,
    );

    // The disclosure folds both agents away and the count fact remains.
    const disclosure = parentRow.querySelector<HTMLElement>(".agent-disclosure");
    assert.ok(disclosure);
    testing.fireEvent.click(disclosure);
    assert.equal(parentRow.getAttribute("aria-expanded"), "false");
    assert.deepEqual(rowTitles(), [
      parent.title,
      "Orphaned agent transcript",
    ]);
    assert.match(
      parentRow.querySelector(".session-row-facts")?.textContent ?? "",
      /2 agents/,
    );

    // Right expands again, following the tree-view keyboard convention.
    testing.fireEvent.keyDown(parentRow, { key: "ArrowRight" });
    assert.equal(parentRow.getAttribute("aria-expanded"), "true");
    assert.equal(rowTitles().length, 4);

    // Collapsing while an agent is selected hands the selection to its parent
    // rather than stranding it on a hidden row.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Review adapter refactor/ }),
    );
    await testing.screen.findByRole("heading", { name: childLate.title });
    testing.fireEvent.keyDown(parentRow, { key: "ArrowLeft" });
    await testing.screen.findByRole("heading", { name: parent.title });
    assert.equal(parentRow.getAttribute("aria-current"), "true");
    assert.equal(parentRow.getAttribute("aria-expanded"), "false");

    // The Agent call in the parent transcript links to the agent's own
    // transcript; opening it also unfolds the parent so the row is visible.
    const transcriptLink = await testing.screen.findByRole("button", {
      name: "Transcript",
    });
    assert.equal(
      transcriptLink.title,
      "Open the agent's transcript — Review adapter refactor",
    );
    testing.fireEvent.click(transcriptLink);
    await testing.screen.findByRole("heading", { name: childLate.title });
    assert.equal(
      testing.screen
        .getByRole("button", { name: /^Review adapter refactor/ })
        .getAttribute("aria-current"),
      "true",
    );
    assert.equal(
      testing.screen
        .getByRole("button", { name: /^Refactor the adapter/ })
        .getAttribute("aria-expanded"),
      "true",
    );

    // The agent's transcript names its parent; returning lands the parent
    // transcript on the highlighted call that spawned the agent.
    const parentReturn = await testing.screen.findByRole("button", {
      name: /^Spawned by Refactor the adapter/,
    });
    trajectoryScrolls.length = 0;
    testing.fireEvent.click(parentReturn);
    await testing.screen.findByRole("heading", { name: parent.title });
    assert.equal(
      testing.screen
        .getByRole("button", { name: /^Refactor the adapter/ })
        .getAttribute("aria-current"),
      "true",
    );
    await testing.waitFor(() =>
      assert.ok(
        dom.window.document.querySelector(".trj-action.is-call-origin"),
      ),
    );
    await testing.waitFor(() => assert.ok(trajectoryScrolls.length > 0));
    // A parent opened on its own carries no call-site focus.
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Spawned by/ }),
      null,
    );
  } finally {
    view.unmount();
    dom.window.close();
  }
});
