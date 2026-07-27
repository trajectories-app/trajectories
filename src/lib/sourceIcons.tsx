import type { ReactNode } from "react";
import { siClaudecode, siLangchain, siPi } from "simple-icons";
import type { TrajectorySource } from "../types";

/**
 * Marks for each supported agent harness.
 *
 * The art comes from a different place for every harness, so no two marks
 * arrive on the same grid, at the same extent, or at the same weight: the
 * OpenAI knot is a hairline that fills its whole viewBox, the pi block is a
 * solid that fills its own, and the Claude Code mark is short and wide. Left
 * as authored they read as eight unrelated sizes in the same tile.
 *
 * So nothing here is rendered as authored. Each mark declares the tight
 * visual bounds of its art - strokes included - and the ink density of that
 * art over the square enclosing those bounds. `placement` resolves the two
 * onto one 24-unit grid: bounds fix the optical box every mark fills, and
 * density trades size against weight so a solid does not overpower an
 * outline. Adding a mark means measuring those two numbers rather than
 * eyeballing a viewBox.
 *
 * Where the art comes from:
 *
 * - Claude Code, LangChain (Deep Agents runs on LangChain's LangGraph) and pi
 *   are imported from the `simple-icons` catalog.
 * - Codex uses the OpenAI mark from the CC0-licensed simple-icons 12.x
 *   release that still carried it, vendored below.
 * - Letta Code uses the mark from letta.com's favicon.
 * - Hermes Agent publishes no vector mark; OpenClaw's lobster and OpenHands'
 *   waving hands carry far too much detail to survive 16px. All three get
 *   plain iconography instead - a quill, a pincer, an open hand - drawn to
 *   this file's weight. They stand for the harness and are not vendor logos.
 * - Sources with no entry, meaning harnesses Trajectory gains after this
 *   catalog was compiled, get the neutral terminal mark.
 */

/** Square grid every mark is resolved onto. */
const GRID = 24;
/** Extent a mark of reference weight fills on that grid. */
const OPTICAL_BOX = 19;
/** Ink density treated as neutral; heavier marks are set smaller, lighter larger. */
const REFERENCE_WEIGHT = 0.47;
/** How strongly weight trades against size. At 0, bounds alone would decide. */
const WEIGHT_EXPONENT = 0.34;
/** Bounds on that trade, so an outlier cannot escape the optical box. */
const MIN_WEIGHT_SCALE = 0.85;
const MAX_WEIGHT_SCALE = 1.15;

interface Mark {
  /**
   * Tight visual bounds of `art`, as [x, y, width, height], in whatever
   * coordinate space `art` happens to be drawn in - `placement` maps that
   * space onto the shared grid, so it never has to be the grid itself.
   */
  bounds: readonly [number, number, number, number];
  /** Ink area of `art` over the square enclosing `bounds`, from 0 to 1. */
  weight: number;
  art: ReactNode;
}

function placement({ bounds, weight }: Mark) {
  const [x, y, width, height] = bounds;
  const weightScale = Math.min(
    MAX_WEIGHT_SCALE,
    Math.max(MIN_WEIGHT_SCALE, (REFERENCE_WEIGHT / weight) ** WEIGHT_EXPONENT),
  );
  const scale = (OPTICAL_BOX / Math.max(width, height)) * weightScale;
  const x0 = GRID / 2 - (x + width / 2) * scale;
  const y0 = GRID / 2 - (y + height / 2) * scale;
  return `translate(${x0} ${y0}) scale(${scale})`;
}

function catalogMark(
  icon: { path: string },
  bounds: Mark["bounds"],
  weight: number,
): Mark {
  return { bounds, weight, art: <path d={icon.path} /> };
}

// OpenAI mark, vendored from simple-icons 12.4.0 (CC0).
const OPENAI_PATH =
  "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z";

// Letta mark, vendored from letta.com's favicon.
const lettaArt = (
  <>
    <path d="M130.929 92.9545H92.9546V130.929H130.929V92.9545Z" />
    <path d="M168.904 42.8702V17H54.9746V42.8702C54.9746 49.5579 49.558 54.9746 42.8702 54.9746H17V168.904H42.8702C49.558 168.904 54.9746 174.32 54.9746 181.008V206.878H168.904V181.008C168.904 174.32 174.32 168.904 181.008 168.904H206.878V54.9746H181.008C174.32 54.9746 168.904 49.5579 168.904 42.8702ZM168.904 156.794C168.904 163.482 163.487 168.898 156.799 168.898H67.0842C60.3965 168.898 54.9799 163.482 54.9799 156.794V67.079C54.9799 60.3912 60.3965 54.9746 67.0842 54.9746H156.799C163.487 54.9746 168.904 60.3912 168.904 67.079V156.794Z" />
  </>
);

// A quill, for Hermes the messenger.
const hermesArt = (
  <path
    fillRule="evenodd"
    d="M20.8 3.2C17.2 1.3 12.3 1.8 9.2 4.9 6.3 7.8 5.3 11.9 6.2 15.5L2.3 19.4A1 1 0 0 0 3.7 20.8L7.6 16.9C11.2 17.8 15.3 16.8 18.2 13.9 21.3 10.8 22.7 6.8 20.8 3.2ZM18.3 5 7.5 15.8 6.8 15.1 17.6 4.3Z"
  />
);

// A pincer: a palm and two opposed jaws, thick enough to hold their gape at
// 16px, where the lobster it stands in for collapses into a blob.
const openClawArt = (
  <>
    <circle cx="7.6" cy="14" r="5.5" />
    <g fill="none" stroke="currentColor" strokeLinecap="round">
      <path d="M9.6 10.4 19.4 5.6" strokeWidth="5.2" />
      <path d="M10.6 17 19.8 15.4" strokeWidth="4.4" />
    </g>
  </>
);

// One open hand. The OpenHands logo waves two, which at 16px is mush.
const openHandsArt = (
  <>
    <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
      <path d="M7.5 13V7.7" />
      <path d="M10.5 13V5.7" />
      <path d="M13.5 13V6" />
      <path d="M16.5 13V8" />
      <path d="M6.1 13.6 3.5 10.7" />
    </g>
    <path d="M5.6 11.6h12.8v3.5a6.4 6.4 0 0 1-12.8 0z" />
  </>
);

// A shell prompt, for harnesses this catalog has never heard of.
const unknownArt = (
  <g
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M4.6 6 10.6 12 4.6 18" />
    <path d="M12.8 18h6.6" />
  </g>
);

const UNKNOWN_MARK: Mark = {
  bounds: [3.27, 4.71, 17.46, 14.58],
  weight: 0.234,
  art: unknownArt,
};

const MARKS: Record<TrajectorySource, Mark> = {
  "claude-code": catalogMark(siClaudecode, [-0.06, 4.44, 24.12, 15.12], 0.418),
  codex: catalogMark({ path: OPENAI_PATH }, [0.12, -0.06, 23.76, 24.12], 0.372),
  "letta-code": {
    bounds: [16.24, 17.08, 190.68, 189.84],
    weight: 0.522,
    art: lettaArt,
  },
  deepagents: catalogMark(siLangchain, [3.27, -0.06, 17.46, 24.12], 0.385),
  hermes: {
    bounds: [2.1, 2.01, 19.62, 18.99],
    weight: 0.462,
    art: hermesArt,
  },
  openclaw: {
    bounds: [2.01, 3, 20.07, 16.56],
    weight: 0.491,
    art: openClawArt,
  },
  openhands: {
    bounds: [2.28, 4.44, 16.2, 17.1],
    weight: 0.593,
    art: openHandsArt,
  },
  pi: catalogMark(siPi, [-0.06, -0.06, 24.12, 24.12], 0.619),
};

export function SourceIcon({
  source,
  size = 16,
}: {
  source: TrajectorySource;
  size?: number;
}) {
  // Data can outrun the compiled catalog: a cache written by a newer build, or
  // a harness Trajectory adds later. Those sources get the neutral mark rather
  // than another harness's.
  const mark =
    (MARKS as Partial<Record<string, Mark>>)[source] ?? UNKNOWN_MARK;
  return (
    <svg
      viewBox={`0 0 ${GRID} ${GRID}`}
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <g transform={placement(mark)}>{mark.art}</g>
    </svg>
  );
}
