// Where a scatter plot writes the names of its sections (concept/apps.md#sections): in the corner
// of each nearest the plot's edges, clear of the texts of its reference lines and of each other.
import type { SectionMark } from "@dipper/core/browser";

/** A box in the plot, in pixels from its top left. */
export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface Plot {
  readonly width: number;
  readonly height: number;
  readonly xAt: (value: number) => number;
  readonly yAt: (value: number) => number;
  /** The width of a name, or of a count, as the plot writes it. */
  readonly widthOf: (text: string) => number;
}

export interface SectionText {
  readonly key: string;
  readonly label: string;
  /** How many points it holds, or undefined where the count doesn't fit. */
  readonly points?: string | undefined;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "middle" | "end";
}

/** The height of a name's line, and its room to the section's edges. */
const LINE = 18;
const PAD = 8;
/** How far a line's text reaches below where it stands. */
const DESCENT = 4;
/** The gap between a name and its count. */
export const COUNT_GAP = 6;
/** The fewest letters a cut name keeps. */
const FEWEST_LETTERS = 3;

export function boxOf({ x, y }: SectionMark, plot: Plot): Box {
  return {
    left: x.from === undefined ? 0 : plot.xAt(x.from),
    right: x.to === undefined ? plot.width : plot.xAt(x.to),
    top: y.to === undefined ? 0 : plot.yAt(y.to),
    bottom: y.from === undefined ? plot.height : plot.yAt(y.from),
  };
}

const overlap = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The name with its count, then alone, then cut short: the first that fits the room. */
function fitted(
  { label, points }: SectionMark,
  room: number,
  widthOf: Plot["widthOf"],
): { label: string; points?: string; width: number } | undefined {
  const width = widthOf(label);
  const count = points === undefined ? undefined : points.toLocaleString("en-US");
  if (count !== undefined) {
    const both = width + COUNT_GAP + widthOf(count);
    if (both <= room) {
      return { label, points: count, width: both };
    }
  }
  if (width <= room) {
    return { label, width };
  }
  for (let kept = label.length - 1; kept >= FEWEST_LETTERS; kept -= 1) {
    const cut = `${label.slice(0, kept).trimEnd()}…`;
    if (widthOf(cut) <= room) {
      return { label: cut, width: widthOf(cut) };
    }
  }
  return undefined;
}

/**
 * The sides of its section to try for a name: the plot's own edge, or the middle between two
 * lines, then the others, for a section too short to clear a line's text by moving down.
 */
function anchorsOf({ x }: SectionMark): SectionText["anchor"][] {
  if (x.from === undefined) {
    return ["start", "end"];
  }
  return x.to === undefined ? ["end", "start"] : ["middle", "start", "end"];
}

const LEFT_OF: Readonly<Record<SectionText["anchor"], (box: Box, width: number) => number>> = {
  start: (box) => box.left + PAD,
  middle: (box, width) => (box.left + box.right - width) / 2,
  end: (box, width) => box.right - PAD - width,
};

/** The tops to try for a name, from the section's outer edge inward. */
function topsOf({ y }: SectionMark, box: Box): number[] {
  const tops: number[] = [];
  for (let top = box.top; top + LINE <= box.bottom; top += LINE / 2) {
    tops.push(top);
  }
  // The lowest row, when there is one above it, writes from the bottom up.
  return y.from === undefined && y.to !== undefined
    ? tops.map((top) => box.bottom - LINE - (top - box.top))
    : tops;
}

/** Each section's name where it stands, without the ones that have no clear room. */
export function placeSections(
  sections: readonly SectionMark[],
  plot: Plot,
  taken: readonly Box[],
): SectionText[] {
  return sections.flatMap((section): SectionText[] => {
    const box = boxOf(section, plot);
    const text = fitted(section, box.right - box.left - 2 * PAD, plot.widthOf);
    if (text === undefined) {
      return [];
    }
    const places = anchorsOf(section).flatMap((anchor) => {
      const left = LEFT_OF[anchor](box, text.width);
      const right = left + text.width;
      return topsOf(section, box).map((top) => ({ anchor, left, right, top, bottom: top + LINE }));
    });
    const clear = places.find((place) => taken.every((other) => !overlap(place, other)));
    if (clear === undefined) {
      return [];
    }
    const { anchor, left, right, bottom } = clear;
    const { label, points } = text;
    const x = { start: left, middle: (left + right) / 2, end: right }[anchor];
    return [{ key: section.key, label, points, x, y: bottom - DESCENT, anchor }];
  });
}
