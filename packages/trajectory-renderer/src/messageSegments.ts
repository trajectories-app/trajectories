export interface TextMessageSegment {
  kind: "text";
  text: string;
}

export interface TaggedMessageSegment {
  kind: "tag";
  label: string;
  text: string;
}

export type TaggedMessageContentSegment =
  | TextMessageSegment
  | TaggedMessageSegment;

export interface ImageMarkerSegment {
  kind: "text" | "image";
  text: string;
}

// Keep this aligned with TITLE_IMAGE_MARKER in scripts/trajectory-worker.mjs
// so a marker stripped from a derived title also collapses in the transcript.
const IMAGE_MARKER_SOURCE =
  /\[Image: source: [^\]\n]*\]|\[Image: \/[^\]\n]*\]|\[Image #\d+\]|\[Image\]|<image\b(?=[^>\r\n]*\bname=(?:"\[Image(?: #\d+)?\]"|'\[Image(?: #\d+)?\]'|\[Image(?: #\d+)?\]))(?=[^>\r\n]*\bpath=(?:"[^"\r\n]+"|'[^'\r\n]+'))[^>\r\n]*>[\t\r\n ]*<\/image>/;

interface TextRange {
  start: number;
  end: number;
}

function imageMarkerPattern() {
  return new RegExp(IMAGE_MARKER_SOURCE.source, "g");
}

export function splitImageMarkers(text: string): ImageMarkerSegment[] {
  const segments: ImageMarkerSegment[] = [];
  let index = 0;

  for (const match of text.matchAll(imageMarkerPattern())) {
    const start = match.index;
    if (start > index) {
      segments.push({ kind: "text", text: text.slice(index, start) });
    }
    segments.push({ kind: "image", text: match[0] });
    index = start + match[0].length;
  }

  if (index < text.length || segments.length === 0) {
    segments.push({ kind: "text", text: text.slice(index) });
  }
  return segments;
}

export function splitTaggedInstructionBlocks(
  text: string,
): TaggedMessageContentSegment[] {
  const wholeMessage = taggedInstructionDetails(text);
  if (wholeMessage) {
    return [{ kind: "tag", label: wholeMessage.label, text }];
  }

  const protectedRanges = markdownCodeRanges(text);
  const segments: TaggedMessageContentSegment[] = [];
  let textStart = 0;
  let cursor = 0;

  while (cursor < text.length) {
    const tagStart = text.indexOf("<", cursor);
    if (tagStart === -1) break;
    const block =
      !rangeContains(protectedRanges, tagStart) &&
      isLineContentStart(text, tagStart)
        ? parseTaggedInstructionBlockAt(text, tagStart)
        : null;
    if (!block) {
      cursor = tagStart + 1;
      continue;
    }

    if (tagStart > textStart) {
      segments.push({ kind: "text", text: text.slice(textStart, tagStart) });
    }

    const tags = [block.tag];
    let blockEnd = block.end;
    while (blockEnd < text.length) {
      const nextStart = skipWhitespace(text, blockEnd);
      const next =
        nextStart < text.length &&
        !rangeContains(protectedRanges, nextStart) &&
        isLineContentStart(text, nextStart)
          ? parseTaggedInstructionBlockAt(text, nextStart)
          : null;
      if (!next) break;
      tags.push(next.tag);
      blockEnd = next.end;
    }

    segments.push({
      kind: "tag",
      label: taggedInstructionLabel(tags),
      text: text.slice(tagStart, blockEnd),
    });
    textStart = blockEnd;
    cursor = blockEnd;
  }

  if (textStart < text.length || segments.length === 0) {
    segments.push({ kind: "text", text: text.slice(textStart) });
  }
  return segments;
}

function taggedInstructionDetails(text: string): { label: string } | null {
  const contentStart = taggedInstructionContentStart(text);
  if (contentStart === null) return null;
  const tags = parseTaggedInstructionSequenceFrom(text.slice(contentStart), 0);
  return tags && tags.length > 0
    ? { label: taggedInstructionLabel(tags) }
    : null;
}

function parseTaggedInstructionSequenceFrom(
  content: string,
  start: number,
): string[] | null {
  const index = skipWhitespace(content, start);
  if (index >= content.length) return [];
  const openingTag = parseOpeningTagAt(content, index);
  if (!openingTag) return null;

  const closing = `</${openingTag.tag}>`;
  let closingStart = openingTag.end;
  while (closingStart < content.length) {
    closingStart = content.indexOf(closing, closingStart);
    if (closingStart === -1) return null;
    const rest = parseTaggedInstructionSequenceFrom(
      content,
      closingStart + closing.length,
    );
    if (rest) return [openingTag.tag, ...rest];
    closingStart += closing.length;
  }
  return null;
}

function parseTaggedInstructionBlockAt(
  content: string,
  start: number,
): { tag: string; end: number } | null {
  const openingTag = parseOpeningTagAt(content, start);
  if (!openingTag) return null;
  const opening = `<${openingTag.tag}>`;
  const closing = `</${openingTag.tag}>`;
  let depth = 1;
  let index = openingTag.end;

  while (index < content.length) {
    const nextOpening = content.indexOf(opening, index);
    const nextClosing = content.indexOf(closing, index);
    if (nextClosing === -1) return null;
    if (nextOpening !== -1 && nextOpening < nextClosing) {
      depth += 1;
      index = nextOpening + opening.length;
      continue;
    }
    depth -= 1;
    index = nextClosing + closing.length;
    if (depth === 0) return { tag: openingTag.tag, end: index };
  }
  return null;
}

function markdownCodeRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let fence: { marker: "`" | "~"; length: number } | null = null;
  let lineStart = 0;

  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = stripTrailingCarriageReturn(text.slice(lineStart, lineEnd));
    const fenceRun = markdownFenceRun(line);
    const lineRange = {
      start: lineStart,
      end: newline === -1 ? lineEnd : lineEnd + 1,
    };

    if (fence) {
      ranges.push(lineRange);
      if (
        fenceRun?.marker === fence.marker &&
        fenceRun.length >= fence.length &&
        trimHorizontalWhitespace(line.slice(fenceRun.end)).length === 0
      ) {
        fence = null;
      }
    } else if (fenceRun) {
      ranges.push(lineRange);
      fence = { marker: fenceRun.marker, length: fenceRun.length };
    } else if (line.startsWith("\t") || line.startsWith("    ")) {
      ranges.push(lineRange);
    }

    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return ranges;
}

function markdownFenceRun(
  line: string,
): { marker: "`" | "~"; length: number; end: number } | null {
  let start = 0;
  while (start < 3 && line[start] === " ") start += 1;
  const marker = line[start];
  if (marker !== "`" && marker !== "~") return null;
  let end = start;
  while (line[end] === marker) end += 1;
  const length = end - start;
  return length >= 3 ? { marker, length, end } : null;
}

function parseOpeningTagAt(
  value: string,
  start: number,
): { tag: string; end: number } | null {
  if (value[start] !== "<") return null;
  const openingEnd = value.indexOf(">", start + 1);
  if (openingEnd === -1) return null;
  const tag = value.slice(start + 1, openingEnd);
  return isInstructionTagName(tag)
    ? { tag, end: openingEnd + 1 }
    : null;
}

function isInstructionTagName(tag: string) {
  return (
    tag.length > 0 &&
    [...tag].every((character) => /[A-Za-z0-9_-]/.test(character))
  );
}

function taggedInstructionLabel(tags: string[]) {
  return [...new Set(tags)].map((tag) => `<${tag}>`).join(" ");
}

function taggedInstructionContentStart(text: string) {
  let start = 0;
  while (start < text.length) {
    const lineEnd = text.indexOf("\n", start);
    const end = lineEnd === -1 ? text.length : lineEnd;
    const line = stripTrailingCarriageReturn(text.slice(start, end));
    if (!line.startsWith("# ") && trimHorizontalWhitespace(line).length > 0) {
      return start;
    }
    if (lineEnd === -1) return null;
    start = lineEnd + 1;
  }
  return null;
}

function isLineContentStart(value: string, index: number) {
  const previousLineEnd = value.lastIndexOf("\n", index - 1);
  const lineStart = previousLineEnd === -1 ? 0 : previousLineEnd + 1;
  return trimHorizontalWhitespace(value.slice(lineStart, index)).length === 0;
}

function rangeContains(ranges: TextRange[], index: number) {
  return ranges.some((range) => index >= range.start && index < range.end);
}

function stripTrailingCarriageReturn(value: string) {
  return value.endsWith("\r") ? value.slice(0, -1) : value;
}

function trimHorizontalWhitespace(value: string) {
  return value.replace(/^[^\S\r\n]+|[^\S\r\n]+$/g, "");
}

function skipWhitespace(value: string, index: number) {
  while (index < value.length && value[index].trim() === "") index += 1;
  return index;
}
