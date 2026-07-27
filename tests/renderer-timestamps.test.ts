import assert from "node:assert/strict";
import test from "node:test";
import {
  formatMessageTimestamp,
  formatTimestamp,
} from "../packages/trajectory-renderer/src/timestamps";

const now = Date.parse("2026-07-27T12:00:00.000Z");

test("message timestamps are relative within the recent window", () => {
  assert.equal(
    formatMessageTimestamp("2026-07-27T11:59:40.000Z", now, "en"),
    "now",
  );
  assert.equal(
    formatMessageTimestamp("2026-07-27T11:58:00.000Z", now, "en"),
    "2 minutes ago",
  );
  assert.equal(
    formatMessageTimestamp("2026-07-27T09:00:00.000Z", now, "en"),
    "3 hours ago",
  );
  assert.equal(
    formatMessageTimestamp("2026-07-26T12:00:00.000Z", now, "en"),
    "yesterday",
  );
});

test("older and invalid message timestamps preserve absolute formatting", () => {
  const older = "2026-07-19T12:00:00.000Z";
  assert.equal(
    formatMessageTimestamp(older, now, "en"),
    formatTimestamp(older, "en"),
  );
  assert.equal(formatMessageTimestamp("not-a-date", now, "en"), "not-a-date");
});
