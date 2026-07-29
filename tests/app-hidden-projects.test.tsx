import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySummary,
} from "../src/types";
import { HIDDEN_PROJECTS_KEY } from "../src/lib/hiddenProjects";

function summary(
  id: string,
  title: string,
  cwd: string,
  extra: Partial<TrajectorySummary> = {},
): TrajectorySummary {
  return {
    id,
    source: "claude-code",
    path: `/tmp/${id}.jsonl`,
    title,
    updatedAt: "2026-07-27T12:00:00.000Z",
    model: "claude-test",
    cwd,
    ...extra,
  };
}

const alphaParent = summary("alpha-1", "Alpha task", "/workspace/alpha");
const alphaAgent = summary(
  "alpha-agent",
  "Alpha agent task",
  "/workspace/alpha",
  {
    updatedAt: "2026-07-27T11:00:00.000Z",
    agent: { parentId: "alpha-1", agentType: "Explore" },
  },
);
// A worktree checkout beneath the alpha project hides along with it.
const alphaWorktree = summary(
  "alpha-wt",
  "Alpha worktree task",
  "/workspace/alpha/.claude/worktrees/feature",
  { updatedAt: "2026-07-27T10:30:00.000Z" },
);
const beta = summary("beta-1", "Beta task", "/workspace/beta", {
  updatedAt: "2026-07-27T10:00:00.000Z",
});

function detail(value: TrajectorySummary): StoredTrajectory {
  return {
    ...value,
    diagnostics: [],
    records: [
      { role: "meta", source: "claude-code", cwd: value.cwd },
      {
        role: "user",
        content: `${value.title} instructions.`,
        timestamp: value.updatedAt ?? "2026-07-27T11:00:00.000Z",
      },
      {
        role: "assistant",
        content: "Done.",
        timestamp: value.updatedAt ?? "2026-07-27T11:30:00.000Z",
      },
    ],
  };
}

test("projects can be hidden, temporarily revealed, and unhidden", async () => {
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

  const summaries = [alphaParent, alphaAgent, alphaWorktree, beta];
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
    const found = summaries.find((item) => item.id === id);
    return found ? detail(found) : null;
  };
  backend.searchTrajectories = async () => [];
  backend.loadOriginalTrajectory = async () => null;
  backend.originalTrajectoryAvailable = async () => false;
  backend.syncSource = async (source): Promise<SourceLibrary> =>
    source === "claude-code"
      ? structuredClone(claudeLibrary)
      : { source, trajectories: [], complete: true };

  const view = testing.render(<App />);
  try {
    await testing.screen.findByRole("heading", { name: "Alpha task" });
    const chipCount = () =>
      dom.window.document
        .querySelector(
          '.session-chip[title="Anthropic Claude Code JSONL sessions"]',
        )
        ?.querySelector(".session-chip-count")?.textContent;
    // Agents don't count; alpha (with worktree) and beta do.
    assert.equal(chipCount(), "3");

    // Hiding the selected session's project sweeps out the project itself,
    // its agents, and worktree checkouts beneath it.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Library options" }),
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Hide project alpha" }),
    );
    await testing.screen.findByRole("heading", { name: "Beta task" });
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Alpha task/ }),
      null,
    );
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Alpha worktree task/ }),
      null,
    );
    assert.ok(testing.screen.getByRole("button", { name: /^Beta task/ }));
    assert.equal(chipCount(), "1");
    assert.deepEqual(
      JSON.parse(
        dom.window.localStorage.getItem(HIDDEN_PROJECTS_KEY) ?? "[]",
      ),
      ["/workspace/alpha"],
    );

    // "Show hidden projects" reveals them without forgetting the filter.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Library options" }),
    );
    const revealToggle = testing.screen.getByRole("checkbox", {
      name: "Show hidden projects",
    });
    testing.fireEvent.click(revealToggle);
    await testing.screen.findByRole("button", { name: /^Alpha task/ });
    assert.equal(chipCount(), "3");
    testing.fireEvent.click(revealToggle);
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("button", { name: /^Alpha task/ }),
        null,
      ),
    );

    // While alpha is hidden, its row in the menu unhides it for good; the
    // reveal toggle disappears with the last hidden project.
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Unhide project alpha" }),
    );
    await testing.screen.findByRole("button", { name: /^Alpha task/ });
    assert.equal(chipCount(), "3");
    assert.equal(
      testing.screen.queryByRole("checkbox", {
        name: "Show hidden projects",
      }),
      null,
    );
    assert.deepEqual(
      JSON.parse(
        dom.window.localStorage.getItem(HIDDEN_PROJECTS_KEY) ?? "[]",
      ),
      [],
    );
  } finally {
    view.unmount();
    dom.window.close();
  }
});
