import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the main window is allowed to start titlebar dragging", () => {
  const capability = JSON.parse(
    readFileSync(
      new URL("../src-tauri/capabilities/default.json", import.meta.url),
      "utf8",
    ),
  ) as { permissions: Array<string | { identifier: string }> };

  assert.ok(
    capability.permissions.includes("core:window:allow-start-dragging"),
  );
});
