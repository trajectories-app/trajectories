import assert from "node:assert/strict";
import test from "node:test";
import {
  splitImageMarkers,
  splitTaggedInstructionBlocks,
} from "../packages/trajectory-renderer/src/messageSegments";

test("recognizes image references without exposing their source paths", () => {
  const codexMarker =
    '<image name=[Image] path="/private/tmp/paste.png">\n</image>';
  const numberedMarker =
    '<image name="[Image #3]" path="/private/tmp/screenshot.png">\n</image>';
  const segments = splitImageMarkers(
    `Start [Image] [Image #2] [Image: source: /private/cache/3.png] ${codexMarker} ${numberedMarker} end`,
  );

  assert.equal(
    segments.filter((segment) => segment.kind === "image").length,
    5,
  );
  assert.equal(segments.at(0)?.text, "Start ");
  assert.equal(segments.at(-1)?.text, " end");
  assert.ok(
    segments.every(
      (segment) => !segment.text.includes("/private/tmp/screenshot.png") ||
        segment.kind === "image",
    ),
  );
});

test("collapses complete tagged instruction messages behind their tag labels", () => {
  const text = [
    "# AGENTS.md instructions",
    "",
    "<INSTRUCTIONS>",
    "Keep this hidden until expanded.",
    "</INSTRUCTIONS>",
    "<environment_context>",
    "<cwd>/private/project</cwd>",
    "</environment_context>",
  ].join("\n");

  assert.deepEqual(splitTaggedInstructionBlocks(text), [
    {
      kind: "tag",
      label: "<INSTRUCTIONS> <environment_context>",
      text,
    },
  ]);
});

test("isolates embedded line-leading tag blocks but preserves XML examples", () => {
  const text = [
    "Keep this prose.",
    "",
    "```xml",
    "<example>",
    "Visible fenced XML.",
    "</example>",
    "```",
    "",
    "<system-reminder>",
    "Collapsed injected context.",
    "</system-reminder>",
    "",
    "Explain <strong>inline markup</strong> too.",
  ].join("\n");
  const segments = splitTaggedInstructionBlocks(text);

  assert.equal(segments.length, 3);
  assert.equal(segments[1]?.kind, "tag");
  assert.equal(
    segments[1]?.kind === "tag" ? segments[1].label : null,
    "<system-reminder>",
  );
  assert.match(segments[0]?.text ?? "", /Visible fenced XML/);
  assert.match(segments[2]?.text ?? "", /<strong>inline markup<\/strong>/);
});
