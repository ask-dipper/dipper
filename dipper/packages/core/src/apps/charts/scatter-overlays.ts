// What a scatter plot draws over its points (concept/apps.md#reference-lines, #trendlines): each
// axis's reference lines, the names of the sections they make, and its trendline. An average, a median, and the trendline are worked
// out from every point the plot draws, whatever its group.
import {
  columnLabel,
  formatNumber,
  type LineAt,
  type ScatterComponent,
  type Section,
  type Settled,
  type Trendline,
  type TrendlineKind,
} from "@dipper/contracts";
import { computedMark, presetMark, type ReferenceMark } from "./reference-lines.ts";
import { sectionMarks, type SectionMark } from "./scatter-sections.ts";
import type { ScatterAxis, ScatterData } from "./scatter.ts";
import { trendOf, type LogAxes, type XY } from "./trendline.ts";

export interface ScatterOverlaySpec {
  /** Its reference lines, with every number read. */
  readonly lines?: Settled["axisLines"];
  readonly trendline?: Trendline | undefined;
  /** Names for the sections every one of its lines makes. */
  readonly sections?: readonly Section[] | undefined;
}

/**
 * What the plot draws over its points, with its lines' numbers read. A line with no number yet
 * leaves the sections beside it unknown, so the plot names none until every line has one.
 */
export function overlaySpecOf(
  { reference_lines: set, trendline, sections }: ScatterComponent,
  lines: Settled["axisLines"],
): ScatterOverlaySpec {
  const all = (["x", "y"] as const).every((axis) => lines?.[axis]?.length === set?.[axis]?.length);
  return { lines, trendline, ...(all ? { sections } : {}) };
}

export interface ScatterOverlays {
  /** Vertical lines, each at a value of x. */
  readonly x: readonly ReferenceMark[];
  /** Horizontal lines, each at a value of y. */
  readonly y: readonly ReferenceMark[];
  /** The sections it names, each between its lines. */
  readonly sections: readonly SectionMark[];
  readonly trend?: { readonly name: string; readonly points: readonly XY[] } | undefined;
  /** Why the plot's trendline isn't drawn, when its points have none. */
  readonly note?: string | undefined;
}

export const NO_OVERLAYS: ScatterOverlays = { x: [], y: [], sections: [] };

const TRENDS: Readonly<Record<TrendlineKind, string>> = {
  linear: "Linear trend",
  logarithmic: "Logarithmic trend",
  exponential: "Exponential trend",
  moving_average: "Moving average",
};

/** The plot's points: each row's x, and its y under its group's key. */
function pointsOf({ rows, groups }: ScatterData): XY[] {
  return rows.flatMap((row) => {
    const x = row["x"];
    const y = groups.map((group) => row[group.key]).find((value) => typeof value === "number");
    return typeof x === "number" && typeof y === "number" ? [{ x, y }] : [];
  });
}

/** One axis's line, or none for an average or median of part of the data, or of no points. */
function markOf(
  line: LineAt<number>,
  key: string,
  axis: ScatterAxis,
  values: readonly number[] | undefined,
): ReferenceMark[] {
  const write = (value: number): string => formatNumber(value, axis.column.format, axis.format);
  if (!("how" in line)) {
    return [presetMark(line, key, write(line.value))];
  }
  return values === undefined
    ? []
    : computedMark(line, key, values, { write, of: columnLabel(axis.column) });
}

function trendlineOf(
  trendline: Trendline | undefined,
  points: readonly XY[] | undefined,
  axes: LogAxes,
): Pick<ScatterOverlays, "trend" | "note"> {
  if (trendline === undefined || points === undefined) {
    return {};
  }
  const trend = trendOf(trendline, points, axes);
  return "reason" in trend
    ? { note: trend.reason }
    : { trend: { name: TRENDS[trendline.how], points: trend.points } };
}

/**
 * The lines the plot draws. When rows are missing past the row limit (`truncated`), it draws only
 * preset values: anything worked out would be of part of the data.
 */
export function scatterOverlays(
  spec: ScatterOverlaySpec,
  data: ScatterData,
  truncated: boolean,
): ScatterOverlays {
  const points = truncated ? undefined : pointsOf(data);
  const marks = (side: "x" | "y"): ReferenceMark[] =>
    (spec.lines?.[side] ?? []).flatMap((line, index) =>
      markOf(
        line,
        `${side}${String(index)}`,
        data[side],
        points?.map((point) => point[side]),
      ),
    );
  const x = marks("x");
  const y = marks("y");
  // An average of part of the data isn't drawn, and nor are the sections it would make.
  const drawn = (["x", "y"] as const).every(
    (side) => (side === "x" ? x : y).length === (spec.lines?.[side]?.length ?? 0),
  );
  const levels = { x: x.map(({ value }) => value), y: y.map(({ value }) => value) };
  return {
    x,
    y,
    sections: drawn ? sectionMarks(spec.sections ?? [], levels, points) : [],
    ...trendlineOf(spec.trendline, points, data),
  };
}
