import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  collectTrajectorySearchRanges,
  MAX_TRAJECTORY_SEARCH_MATCHES,
} from "../src/lib/trajectorySearch";

test("trajectory search collects literal case-insensitive DOM ranges", () => {
  const dom = new JSDOM(
    "<main><p>Alpha beta ALPHA.</p><p>alpha-beta</p></main>",
  );
  const root = dom.window.document.querySelector("main");
  assert.ok(root);

  const ranges = collectTrajectorySearchRanges(root, "alpha.");
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0]?.toString(), "ALPHA.");

  const caseInsensitive = collectTrajectorySearchRanges(root, "alpha");
  assert.deepEqual(
    caseInsensitive.map((range) => range.toString()),
    ["Alpha", "ALPHA", "alpha"],
  );
  dom.window.close();
});

test("trajectory search caps broad queries", () => {
  const dom = new JSDOM(`<main>${"a".repeat(2100)}</main>`);
  const root = dom.window.document.querySelector("main");
  assert.ok(root);

  assert.equal(
    collectTrajectorySearchRanges(root, "a").length,
    MAX_TRAJECTORY_SEARCH_MATCHES,
  );
  dom.window.close();
});
