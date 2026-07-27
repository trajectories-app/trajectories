export const TRAJECTORY_SEARCH_HIGHLIGHT = "trajectory-search-match";
export const TRAJECTORY_SEARCH_ACTIVE_HIGHLIGHT =
  "trajectory-search-active-match";
export const MAX_TRAJECTORY_SEARCH_MATCHES = 2000;

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}

interface HighlightLike {
  add(range: Range): void;
}

function highlightRegistry(): HighlightRegistryLike | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  return (CSS as unknown as { highlights: HighlightRegistryLike }).highlights;
}

function highlightConstructor(): (new () => HighlightLike) | null {
  const constructor = (globalThis as Record<string, unknown>).Highlight;
  return typeof constructor === "function"
    ? (constructor as new () => HighlightLike)
    : null;
}

function buildHighlight(
  Highlight: new () => HighlightLike,
  ranges: Range[],
) {
  const highlight = new Highlight();
  for (const range of ranges) highlight.add(range);
  return highlight;
}

export function applyTrajectorySearchHighlights(
  ranges: Range[],
  activeIndex: number,
) {
  const registry = highlightRegistry();
  const Highlight = highlightConstructor();
  if (!registry || !Highlight) return;
  if (ranges.length === 0) {
    clearTrajectorySearchHighlights();
    return;
  }
  registry.set(
    TRAJECTORY_SEARCH_HIGHLIGHT,
    buildHighlight(Highlight, ranges),
  );
  const active = ranges[activeIndex];
  if (active) {
    registry.set(
      TRAJECTORY_SEARCH_ACTIVE_HIGHLIGHT,
      buildHighlight(Highlight, [active]),
    );
  } else {
    registry.delete(TRAJECTORY_SEARCH_ACTIVE_HIGHLIGHT);
  }
}

export function clearTrajectorySearchHighlights() {
  const registry = highlightRegistry();
  registry?.delete(TRAJECTORY_SEARCH_HIGHLIGHT);
  registry?.delete(TRAJECTORY_SEARCH_ACTIVE_HIGHLIGHT);
}

export function collectTrajectorySearchRanges(
  root: HTMLElement,
  term: string,
): Range[] {
  if (!term) return [];
  const source = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(source, "gi");
  const document = root.ownerDocument;
  const walker = document.createTreeWalker(
    root,
    document.defaultView?.NodeFilter.SHOW_TEXT ?? 4,
  );
  const ranges: Range[] = [];

  collect: for (
    let node = walker.nextNode();
    node;
    node = walker.nextNode()
  ) {
    const text = node.nodeValue;
    if (!text) continue;
    for (const match of text.matchAll(pattern)) {
      if (!match[0]) continue;
      const start = match.index ?? 0;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + match[0].length);
      ranges.push(range);
      if (ranges.length >= MAX_TRAJECTORY_SEARCH_MATCHES) break collect;
    }
  }
  return ranges;
}

function rangeRect(range: Range): DOMRect | null {
  const getRect = (
    range as Range & { getBoundingClientRect?: () => DOMRect }
  ).getBoundingClientRect;
  return typeof getRect === "function" ? getRect.call(range) : null;
}

export function nearestTrajectorySearchRangeIndex(
  viewport: HTMLElement,
  ranges: Range[],
) {
  if (ranges.length === 0) return -1;
  const viewportTop = viewport.getBoundingClientRect().top;
  const index = ranges.findIndex((range) => {
    const rect = rangeRect(range);
    return rect ? rect.bottom >= viewportTop : true;
  });
  return index === -1 ? ranges.length - 1 : index;
}

export function scrollTrajectorySearchRangeIntoView(
  viewport: HTMLElement,
  range: Range,
) {
  const rect = rangeRect(range);
  if (!rect) return;
  const view = viewport.getBoundingClientRect();
  const margin = 40;
  if (rect.top >= view.top + margin && rect.bottom <= view.bottom - margin) {
    return;
  }
  viewport.scrollTop += rect.top - view.top - view.height / 2;
}
