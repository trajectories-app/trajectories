import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type {
  LibraryState,
  SourceLibrary,
  StoredTrajectory,
  TrajectorySource,
  TrajectorySummary,
} from "../src/types";
import { STARRED_TRAJECTORIES_KEY } from "../src/lib/starredTrajectories";

function summary(id: string, title: string): TrajectorySummary {
  return {
    id,
    source: "claude-code",
    path: `/tmp/${id}.jsonl`,
    title,
    updatedAt: "2026-07-27T00:00:00.000Z",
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
        content: "First answer.",
        timestamp: "2026-07-27T00:00:01.000Z",
      },
      {
        role: "user",
        content: "Second user message.",
        timestamp: "2026-07-27T00:00:02.000Z",
      },
      {
        role: "assistant",
        content: "Second answer.",
        timestamp: "2026-07-27T00:00:03.000Z",
      },
      {
        role: "user",
        content: "Third user message.",
        timestamp: "2026-07-27T00:00:04.000Z",
      },
    ],
  };
}

test("search uses backend results without replacing the saved selection", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://127.0.0.1:1420/",
    pretendToBeVisual: true,
  });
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
  let copyShouldFail = true;
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {
        if (copyShouldFail) throw new Error("clipboard denied");
      },
    },
  });
  const listScrolls: ScrollToOptions[] = [];
  const trajectoryScrolls: ScrollToOptions[] = [];
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value(options?: ScrollToOptions | number) {
      if (
        this instanceof dom.window.HTMLElement &&
        this.classList.contains("session-list") &&
        typeof options === "object"
      ) {
        listScrolls.push(options);
      } else if (
        this instanceof dom.window.HTMLElement &&
        this.classList.contains("trajectory-scroll") &&
        typeof options === "object"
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
  Object.defineProperty(dom.window.HTMLElement.prototype, "getBoundingClientRect", {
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
  });

  const first = summary("first", "First trajectory");
  const second = summary("second", "Second trajectory");
  delete second.cwd;
  second.syncError =
    "Transcript did not contain any normalizable assistant records.";
  const codex = {
    ...summary("codex-first", "Codex trajectory"),
    source: "codex" as const,
    model: "gpt-test",
  };
  const sourceLibrary: SourceLibrary = {
    source: "claude-code",
    trajectories: [first, second],
    syncedAt: "2026-07-27T00:00:00.000Z",
    complete: true,
  };
  const codexLibrary: SourceLibrary = {
    source: "codex",
    trajectories: [codex],
    syncedAt: "2026-07-27T00:00:00.000Z",
    complete: true,
  };
  const deepAgentsLibrary: SourceLibrary = {
    source: "deepagents",
    trajectories: [],
    syncedAt: "2026-07-27T00:00:00.000Z",
    complete: false,
  };
  const library: LibraryState = {
    version: 2,
    firstLaunch: false,
    sources: {
      "claude-code": sourceLibrary,
      codex: codexLibrary,
      deepagents: deepAgentsLibrary,
    },
  };
  const loaded: string[] = [];

  const [{ default: App }, { backend }, testing] = await Promise.all([
    import("../src/App"),
    import("../src/lib/backend"),
    import("@testing-library/react"),
  ]);
  backend.loadLibrary = async () => structuredClone(library);
  backend.loadTrajectory = async (_source, id) => {
    loaded.push(id);
    const trajectory = [first, second, codex].find((item) => item.id === id);
    return trajectory ? detail(trajectory) : null;
  };
  backend.searchTrajectories = async () => [second.id];
  backend.loadOriginalTrajectory = async () => null;
  backend.syncSource = async (
    source: TrajectorySource,
  ): Promise<SourceLibrary> =>
    source === "claude-code"
      ? structuredClone(sourceLibrary)
      : source === "codex"
        ? structuredClone(codexLibrary)
        : source === "deepagents"
          ? structuredClone(deepAgentsLibrary)
        : { source, trajectories: [], complete: true };

  const view = testing.render(<App />);
  try {
    await testing.screen.findByRole("heading", { name: first.title });
    assert.equal(loaded[0], first.id);
    // The list opens with a diary date separator, then fixed-height rows.
    const firstVirtualItem = dom.window.document.querySelector<HTMLElement>(
      ".session-virtual-item",
    );
    assert.equal(firstVirtualItem?.style.height, "31px");
    const firstDayHeader =
      firstVirtualItem?.querySelector(".session-day-header");
    assert.ok(firstDayHeader?.textContent);
    // Both visible fixtures share one day, so the opening group holds both.
    assert.equal(
      firstDayHeader?.querySelector(".session-day-count")?.textContent,
      "2",
    );
    assert.equal(
      dom.window.document
        .querySelector<HTMLElement>(".session-row")
        ?.closest<HTMLElement>(".session-virtual-item")?.style.height,
      "53px",
    );
    assert.equal(
      dom.window.document
        .querySelector('.session-chip[title="Anthropic Claude Code JSONL sessions"]')
        ?.querySelector(".session-chip-count")?.textContent,
      "2",
    );
    assert.equal(
      dom.window.document
        .querySelector('.session-chip[title="OpenAI Codex rollout sessions"]')
        ?.querySelector(".session-chip-count")?.textContent,
      "1",
    );
    const allSessions = testing.screen.getByRole("button", { name: /^All/ });
    assert.equal(
      dom.window.document.querySelector(".session-chips .session-chip"),
      allSessions,
    );
    testing.fireEvent.click(allSessions);
    await testing.screen.findByRole("heading", { name: "All" });
    const allClaudeRow = testing.screen.getByRole("button", {
      name: /^First trajectory/,
    });
    const allClaudeIcon = allClaudeRow.querySelector<HTMLElement>(
      '.session-row-source-icon[data-source="claude-code"]',
    );
    assert.ok(allClaudeIcon);
    assert.ok(allClaudeIcon.querySelector("svg"));
    assert.equal(
      allClaudeIcon.style.getPropertyValue("--source-accent"),
      "#d98b62",
    );
    assert.doesNotMatch(
      allClaudeRow.querySelector(".session-row-facts")?.textContent ?? "",
      /Claude Code/,
    );
    assert.ok(
      testing.screen.getByRole("button", { name: /^Codex trajectory/ }),
    );
    assert.ok(
      testing.screen.getByRole("button", { name: "Refresh All sessions" }),
    );
    // The almanac spine: both visible sessions share one day, so exactly one
    // bar is active; a (keyboard) click on it scrolls the list to that day.
    const spineDay = testing.screen.getByRole("button", {
      name: /2 sessions$/,
    });
    assert.ok(spineDay.closest(".session-spine"));
    const scrollsBeforeSpineJump = listScrolls.length;
    testing.fireEvent.click(spineDay);
    assert.ok(listScrolls.length > scrollsBeforeSpineJump);
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Claude Code/ }),
    );
    await testing.screen.findByRole("heading", { name: first.title });
    assert.equal(testing.screen.queryByText("Trajectories"), null);
    const titlebarButtons = Array.from(
      dom.window.document.querySelectorAll(".titlebar-left button"),
    );
    assert.deepEqual(
      titlebarButtons.slice(0, 2).map((button) => button.getAttribute("aria-label")),
      ["Open Trajectories welcome", "Hide sessions"],
    );
    const titlebar = dom.window.document.querySelector(".titlebar");
    assert.ok(titlebar?.hasAttribute("data-tauri-drag-region"));
    for (const region of [".titlebar-left", ".titlebar-center", ".titlebar-right"]) {
      assert.ok(
        titlebar?.querySelector(region)?.hasAttribute("data-tauri-drag-region"),
        `${region} should be a window drag region`,
      );
    }
    assert.equal(
      titlebar?.querySelector("button[data-tauri-drag-region]"),
      null,
      "titlebar controls should remain interactive",
    );
    testing.fireEvent.click(titlebarButtons[0]);
    await testing.screen.findByRole("heading", {
      name: "Welcome to Trajectories",
    });
    assert.ok(dom.window.document.querySelector(".app-shell.showing-welcome"));
    testing.fireEvent.click(
      testing.screen.getByRole("button", {
        name: "Return to the trajectories library",
      }),
    );
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("heading", {
          name: "Welcome to Trajectories",
        }),
        null,
      ),
    );
    const sessionsResize = testing.screen.getByRole("separator", {
      name: "Resize sessions pane",
    });
    assert.equal(sessionsResize.getAttribute("aria-valuemin"), "240");
    assert.equal(sessionsResize.getAttribute("aria-valuenow"), "324");
    trajectoryScrolls.length = 0;
    testing.fireEvent.keyDown(sessionsResize, { key: "ArrowLeft" });
    assert.equal(sessionsResize.getAttribute("aria-valuenow"), "312");
    assert.equal(
      dom.window.document
        .querySelector<HTMLElement>(".app-shell")
        ?.style.getPropertyValue("--session-pane-width"),
      "312px",
    );
    testing.fireEvent.doubleClick(sessionsResize);
    assert.equal(sessionsResize.getAttribute("aria-valuenow"), "324");
    assert.equal(trajectoryScrolls.length, 0);
    await testing.screen.findByText("1 of 3");
    assert.equal(
      testing.fireEvent.keyDown(dom.window.document.body, { key: "ArrowLeft" }),
      false,
    );
    await testing.waitFor(() => assert.ok(trajectoryScrolls.length > 0));
    trajectoryScrolls.length = 0;
    assert.equal(
      testing.fireEvent.keyDown(dom.window.document.body, {
        key: "ArrowRight",
      }),
      false,
    );
    await testing.waitFor(() => assert.ok(trajectoryScrolls.length > 0));
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Library options" }),
    );
    const showUnusedAgents = testing.screen.getByRole("checkbox", {
      name: "Show unused agents",
    });
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Deep Agents/ }),
      null,
    );
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Hermes/ }),
      null,
    );
    testing.fireEvent.click(showUnusedAgents);
    assert.ok(testing.screen.getByRole("button", { name: /^Deep Agents/ }));
    assert.ok(testing.screen.getByRole("button", { name: /^Hermes/ }));
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Deep Agents/ }),
    );
    await testing.screen.findByRole("heading", { name: "Deep Agents" });
    assert.equal(testing.screen.queryByText("Still importing…"), null);
    assert.match(
      testing.screen.getByRole("button", {
        name: "Refresh Deep Agents sessions",
      }).title,
      /updated/,
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Claude Code/ }),
    );
    await testing.screen.findByRole("heading", { name: first.title });
    testing.fireEvent.click(showUnusedAgents);
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Deep Agents/ }),
      null,
    );
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Hermes/ }),
      null,
    );
    assert.equal(testing.screen.queryByRole("listbox"), null);
    assert.ok(testing.screen.getByRole("list", { name: "Sessions" }));
    assert.ok(
      await testing.screen.findByRole("button", { name: /^First trajectory/ }),
    );
    assert.equal(testing.fireEvent.keyDown(dom.window.document.body, {
      key: "Tab",
      ctrlKey: true,
    }), false);
    await testing.screen.findByRole("heading", { name: codex.title });
    assert.equal(testing.fireEvent.keyDown(dom.window.document.body, {
      key: "Tab",
      ctrlKey: true,
      shiftKey: true,
    }), false);
    await testing.screen.findByRole("heading", { name: first.title });

    // The old metadata card lives in the Inspector now (⌘I).
    assert.equal(
      testing.screen.queryByRole("button", {
        name: "Hide trajectory metadata",
      }),
      null,
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Show the Inspector" }),
    );
    await testing.screen.findByRole("tab", { name: /Import notes/ });
    assert.equal(
      testing.screen.queryByRole("button", { name: "Reveal in Finder" }),
      null,
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Close inspector" }),
    );
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("tab", { name: /Import notes/ }),
        null,
      ),
    );

    // Empty sessions stay out of the ranked list until revealed.
    listScrolls.length = 0;
    assert.equal(
      testing.screen.queryByRole("button", { name: /^Empty session/ }),
      null,
    );
    const showEmptySessions = testing.screen.getByRole("checkbox", {
      name: "Show empty sessions",
    });
    assert.equal(showEmptySessions.getAttribute("aria-checked"), null);
    assert.equal((showEmptySessions as HTMLInputElement).checked, false);
    assert.equal(
      testing.screen.queryByText(/empty sessions? hidden/i),
      null,
    );
    testing.fireEvent.click(showEmptySessions);
    assert.equal((showEmptySessions as HTMLInputElement).checked, true);
    const emptyTrajectoryButton = await testing.screen.findByRole("button", {
      name: /^Empty session/,
    });
    assert.doesNotMatch(emptyTrajectoryButton.textContent ?? "", /second/);
    const firstTrajectoryButton = testing.screen.getByRole("button", {
      name: /^First trajectory/,
    });
    firstTrajectoryButton.focus();
    assert.equal(
      testing.fireEvent.keyDown(firstTrajectoryButton, { key: "ArrowDown" }),
      false,
    );
    await testing.screen.findByRole("heading", { name: "Empty session" });
    assert.equal(dom.window.document.activeElement, emptyTrajectoryButton);
    assert.ok(listScrolls.length > 0);
    listScrolls.length = 0;
    assert.equal(
      testing.fireEvent.keyDown(emptyTrajectoryButton, { key: "ArrowUp" }),
      false,
    );
    await testing.screen.findByRole("heading", { name: first.title });
    assert.equal(dom.window.document.activeElement, firstTrajectoryButton);
    assert.ok(listScrolls.length > 0);

    // Bare Up/Down anywhere step the session selection, mirroring the way
    // bare Left/Right step through a transcript's messages.
    listScrolls.length = 0;
    assert.equal(
      testing.fireEvent.keyDown(dom.window.document.body, {
        key: "ArrowDown",
      }),
      false,
    );
    await testing.screen.findByRole("heading", { name: "Empty session" });
    assert.ok(listScrolls.length > 0);
    assert.equal(
      testing.fireEvent.keyDown(dom.window.document.body, { key: "ArrowUp" }),
      false,
    );
    await testing.screen.findByRole("heading", { name: first.title });
    // Modified strokes and keystrokes bound for a control stay untouched.
    assert.equal(
      testing.fireEvent.keyDown(dom.window.document.body, {
        key: "ArrowDown",
        metaKey: true,
      }),
      true,
    );
    assert.equal(
      testing.fireEvent.keyDown(
        testing.screen.getByRole("searchbox", { name: "Search sessions" }),
        { key: "ArrowDown" },
      ),
      true,
    );
    await testing.screen.findByRole("heading", { name: first.title });

    listScrolls.length = 0;
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Star Empty session" }),
    );
    await testing.screen.findByRole("button", {
      name: "Unstar Empty session",
    });
    assert.equal(listScrolls.length, 0);
    assert.match(
      dom.window.document.querySelector(".session-row")?.textContent ?? "",
      /^Empty session/,
    );

    const starredEmptyButton = testing.screen.getByRole("button", {
      name: "Unstar Empty session",
    });
    const starredEmptyItem = starredEmptyButton.closest<HTMLElement>(
      ".session-virtual-item",
    );
    assert.ok(starredEmptyItem);
    Object.defineProperty(starredEmptyItem, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 700,
        top: 700,
        right: 800,
        bottom: 755,
        left: 0,
        width: 800,
        height: 55,
        toJSON: () => ({}),
      }),
    });
    testing.fireEvent.click(starredEmptyButton);
    await testing.screen.findByRole("button", { name: "Star Empty session" });
    assert.equal(listScrolls.length, 0);

    listScrolls.length = 0;
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Star Empty session" }),
    );
    await testing.screen.findByRole("button", {
      name: "Unstar Empty session",
    });
    assert.equal(listScrolls.at(-1)?.behavior, "smooth");

    Object.defineProperty(starredEmptyItem, "getBoundingClientRect", {
      configurable: true,
      value: dom.window.HTMLElement.prototype.getBoundingClientRect,
    });
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Empty session/ }),
    );
    await testing.screen.findByRole("heading", { name: "Empty session" });
    const selectedEmptyStar = testing.screen.getByRole("button", {
      name: "Unstar Empty session",
    });
    const selectedEmptyItem = selectedEmptyStar.closest<HTMLElement>(
      ".session-virtual-item",
    );
    assert.ok(selectedEmptyItem);
    Object.defineProperty(selectedEmptyItem, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 700,
        top: 700,
        right: 800,
        bottom: 755,
        left: 0,
        width: 800,
        height: 55,
        toJSON: () => ({}),
      }),
    });
    listScrolls.length = 0;
    testing.fireEvent.click(selectedEmptyStar);
    await testing.screen.findByRole("button", { name: "Star Empty session" });
    assert.equal(listScrolls.at(-1)?.behavior, "auto");

    Object.defineProperty(selectedEmptyItem, "getBoundingClientRect", {
      configurable: true,
      value: dom.window.HTMLElement.prototype.getBoundingClientRect,
    });
    listScrolls.length = 0;
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Star Empty session" }),
    );
    await testing.screen.findByRole("button", {
      name: "Unstar Empty session",
    });
    assert.equal(listScrolls.length, 0);
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^First trajectory/ }),
    );
    await testing.screen.findByRole("heading", { name: first.title });

    const libraryChips =
      dom.window.document.querySelector(".session-chips");
    assert.deepEqual(
      Array.from(libraryChips?.querySelectorAll(".session-chip") ?? [])
        .slice(0, 2)
        .map((button) => button.textContent?.match(/[A-Za-z]+/)?.[0]),
      ["All", "Starred"],
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: /^Starred/ }),
    );
    await testing.screen.findByRole("heading", { name: "Starred" });
    assert.equal(
      testing.screen.queryByRole("button", {
        name: "Refresh Starred sessions",
      }),
      null,
    );
    assert.deepEqual(
      JSON.parse(
        dom.window.localStorage.getItem(STARRED_TRAJECTORIES_KEY) ?? "[]",
      ),
      [{ source: "claude-code", id: second.id }],
    );
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Unstar Empty session" }),
    );
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("button", { name: /^Starred/ }),
        null,
      ),
    );
    await testing.screen.findByRole("heading", { name: "Claude Code" });
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Star First trajectory" }),
    );
    await testing.screen.findByRole("button", {
      name: "Unstar First trajectory",
    });
    testing.act(() => {
      dom.window.localStorage.removeItem(STARRED_TRAJECTORIES_KEY);
      dom.window.dispatchEvent(
        new dom.window.StorageEvent("storage", { key: null }),
      );
    });
    await testing.waitFor(() => {
      assert.equal(
        testing.screen.queryByRole("button", { name: /^Starred/ }),
        null,
      );
      assert.ok(
        testing.screen.getByRole("button", {
          name: "Star First trajectory",
        }),
      );
    });

    testing.fireEvent.keyDown(dom.window.document.body, {
      key: "f",
      metaKey: true,
    });
    const trajectoryFind = await testing.screen.findByRole("searchbox", {
      name: "Find in trajectory",
    });
    assert.equal(dom.window.document.activeElement, trajectoryFind);
    testing.fireEvent.change(trajectoryFind, {
      target: { value: "First trajectory" },
    });
    await testing.screen.findByText("1/1");
    testing.fireEvent.keyDown(trajectoryFind, { key: "Escape" });
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("searchbox", {
          name: "Find in trajectory",
        }),
        null,
      ),
    );

    const copyButton = testing.screen.getByRole("button", {
      name: "Copy session as JSON",
    });
    await testing.waitFor(() => assert.equal(copyButton.hasAttribute("disabled"), false));
    testing.fireEvent.click(copyButton);
    await testing.screen.findByRole("button", {
      name: "Couldn't copy session JSON",
    });
    copyShouldFail = false;
    testing.fireEvent.click(copyButton);
    await testing.screen.findByRole("button", {
      name: "Copied session JSON",
    });

    const search = testing.screen.getByRole("searchbox", {
      name: "Search sessions",
    });
    testing.fireEvent.click(
      testing.screen.getByRole("button", { name: "Hide sessions" }),
    );
    testing.fireEvent.keyDown(dom.window.document.body, {
      key: "f",
      metaKey: true,
      shiftKey: true,
    });
    await testing.screen.findByRole("button", { name: "Hide sessions" });
    await testing.waitFor(() =>
      assert.equal(dom.window.document.activeElement, search),
    );

    testing.fireEvent.change(search, { target: { value: "second" } });
    await testing.screen.findByRole("heading", { name: "Empty session" });

    testing.fireEvent.change(search, { target: { value: "" } });
    await testing.screen.findByRole("heading", { name: first.title });
    assert.ok(loaded.includes(second.id));
    assert.equal(loaded.at(-1), first.id);

    // ⌘K opens the command palette; Escape dismisses it.
    testing.fireEvent.keyDown(dom.window.document.body, {
      key: "k",
      metaKey: true,
    });
    const paletteInput = await testing.screen.findByRole("textbox", {
      name: "Search sessions and actions",
    });
    assert.ok(testing.screen.getByRole("button", { name: /New Window/ }));
    assert.ok(
      testing.screen.getByRole("button", { name: /Refresh every agent/ }),
    );
    testing.fireEvent.keyDown(paletteInput, { key: "Escape" });
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("textbox", {
          name: "Search sessions and actions",
        }),
        null,
      ),
    );

    // "Back to top" stays out of the accessibility tree until the list is
    // scrolled a few hundred pixels deep, then scrolls the list home.
    const sessionList = dom.window.document.querySelector<HTMLElement>(
      ".session-list",
    );
    assert.ok(sessionList);
    assert.equal(
      testing.screen.queryByRole("button", { name: "Back to top" }),
      null,
    );
    sessionList.scrollTop = 400;
    testing.fireEvent.scroll(sessionList);
    const backToTop = await testing.screen.findByRole("button", {
      name: "Back to top",
    });
    listScrolls.length = 0;
    testing.fireEvent.click(backToTop);
    assert.equal(listScrolls.at(-1)?.top, 0);
    sessionList.scrollTop = 0;
    testing.fireEvent.scroll(sessionList);
    await testing.waitFor(() =>
      assert.equal(
        testing.screen.queryByRole("button", { name: "Back to top" }),
        null,
      ),
    );
  } finally {
    view.unmount();
    dom.window.close();
  }
});
