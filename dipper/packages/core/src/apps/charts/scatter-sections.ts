// The sections a scatter plot names (concept/apps.md#sections): where each lies between the
// reference lines, and how many of the plot's points it holds.
import { sectionPlace, type Section } from "@dipper/contracts";
import { themeColor } from "./reference-lines.ts";
import type { XY } from "./trendline.ts";

/** A section's two ends on an axis. An end no line sets is the plot's own edge. */
interface SectionEnds {
  readonly from?: number | undefined;
  readonly to?: number | undefined;
}

export interface SectionMark {
  readonly key: string;
  readonly label: string;
  /** How many points it holds. Undefined when rows are missing past the row limit. */
  readonly points?: number | undefined;
  /** Its tint, when it sets one. */
  readonly color?: string | undefined;
  readonly x: SectionEnds;
  readonly y: SectionEnds;
}

/** The part of an axis at a place from 1, between the levels its lines sit at. */
function endsOf(levels: readonly number[], place: number): SectionEnds {
  const sorted = levels.toSorted((a, b) => a - b);
  return { from: sorted[place - 2], to: sorted[place - 1] };
}

/** A point on a line is past it, so every point is in one section. */
const holds = ({ from = -Infinity, to = Infinity }: SectionEnds, value: number): boolean =>
  value >= from && value < to;

/** The levels the plot's lines sit at, on each axis. */
export interface Levels {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

/** Each named section between the lines, with its points when the plot has all of them. */
export function sectionMarks(
  sections: readonly Section[],
  levels: Levels,
  points: readonly XY[] | undefined,
): SectionMark[] {
  return sections.map((section) => {
    const place = sectionPlace(section);
    const x = endsOf(levels.x, place.x);
    const y = endsOf(levels.y, place.y);
    return {
      key: `${String(place.x)}-${String(place.y)}`,
      label: section.label,
      ...(section.color === undefined ? {} : { color: themeColor(section.color) }),
      ...(points === undefined
        ? {}
        : { points: points.filter((point) => holds(x, point.x) && holds(y, point.y)).length }),
      x,
      y,
    };
  });
}
