import assert from "node:assert/strict";
import test from "node:test";
import {
  HIDDEN_PROJECTS_KEY,
  isHiddenCwd,
  loadHiddenProjects,
  normalizeProjectPath,
  projectPathLabel,
  saveHiddenProjects,
} from "../src/lib/hiddenProjects";

test("hidden paths cover the directory itself and everything beneath it", () => {
  const hidden = ["/Users/x/Code/app"];
  assert.ok(isHiddenCwd("/Users/x/Code/app", hidden));
  assert.ok(isHiddenCwd("/Users/x/Code/app/", hidden));
  assert.ok(isHiddenCwd("/Users/x/Code/app/packages/core", hidden));
  // Worktrees under the project directory hide with it.
  assert.ok(
    isHiddenCwd("/Users/x/Code/app/.claude/worktrees/feature", hidden),
  );
  // Sibling directories sharing a name prefix stay visible.
  assert.ok(!isHiddenCwd("/Users/x/Code/app-2", hidden));
  assert.ok(!isHiddenCwd("/Users/x/Code", hidden));
  assert.ok(!isHiddenCwd(undefined, hidden));
  // Hiding a parent directory hides every project inside it.
  assert.ok(isHiddenCwd("/Users/x/Code/app", ["/Users/x/Code"]));
  assert.ok(isHiddenCwd("/anything", ["/"]));
});

test("project paths normalize and label by their last segment", () => {
  assert.equal(normalizeProjectPath("/Users/x/Code/app/"), "/Users/x/Code/app");
  assert.equal(normalizeProjectPath("  /Users/x/Code/app  "), "/Users/x/Code/app");
  assert.equal(normalizeProjectPath("/"), "/");
  assert.equal(projectPathLabel("/Users/x/Code/app"), "app");
  assert.equal(projectPathLabel("/"), "/");
});

test("hidden projects survive a save/load round-trip and reject junk", () => {
  const storage = new Map<string, string>();
  const previousWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    },
  };
  try {
    saveHiddenProjects(["/Users/x/Code/app", "/Users/x/Code/other"]);
    assert.deepEqual(loadHiddenProjects(), [
      "/Users/x/Code/app",
      "/Users/x/Code/other",
    ]);
    storage.set(
      HIDDEN_PROJECTS_KEY,
      JSON.stringify(["/a/", "/a", 7, "", "   ", null, "/b"]),
    );
    assert.deepEqual(loadHiddenProjects(), ["/a", "/b"]);
    storage.set(HIDDEN_PROJECTS_KEY, "not json");
    assert.deepEqual(loadHiddenProjects(), []);
  } finally {
    (globalThis as { window?: unknown }).window = previousWindow;
  }
});
