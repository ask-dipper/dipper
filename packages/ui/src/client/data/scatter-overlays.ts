// What a scatter plot draws over its points (concept/apps.md#reference-lines, #trendlines): each
// axis's reference lines, and its trendline. An average, a median, and the trendline are worked
// out from every point the plot draws, whatever its group.
import {
  levelOf,
  type AxisReferenceLine,
  type ScatterReferenceLines,
  type Trendline,
  type TrendlineKind,
} from "@dipper/core/browser";
import { columnLabel, formatNumber } from "./format.ts";
import { NAMES, presetMark, themeColor, type ReferenceMark } from "./reference-lines.ts";
import type { ScatterAxis, ScatterData } from "./scatter.ts";
import { trendOf, type LogAxes, type XY } from "./trendline.ts";

export interface ScatterOverlaySpec {
  readonly reference_lines?: ScatterReferenceLines | undefined;
  readonly trendline?: Trendline | undefined;
}

export interface ScatterOverlays {
  /** Vertical lines, each at a value of x. */
  readonly x: readonly ReferenceMark[];
  /** Horizontal lines, each at a value of y. */
  readonly y: readonly ReferenceMark[];
  readonly trend?: { readonly name: string; readonly points: readonly XY[] } | undefined;
  /** Why the plot's trendline isn't drawn, when its points have none. */
  readonly note?: string | undefined;
}

export const NO_OVERLAYS: ScatterOverlays = { x: [], y: [] };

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
  line: AxisReferenceLine,
  key: string,
  axis: ScatterAxis,
  values: readonly number[] | undefined,
): ReferenceMark[] {
  const written = (value: number): string => formatNumber(value, axis.column.format, axis.format);
  if (!("how" in line)) {
    return [presetMark(line, key, written(line.value))];
  }
  const level = values === undefined ? null : levelOf(line.how, values);
  if (level === null) {
    return [];
  }
  const name = NAMES[line.how];
  return [
    {
      key,
      value: level,
      text: `${line.label ?? name} ${written(level)}`,
      hint: `${name} of ${columnLabel(axis.column)}: ${written(level)}`,
      color: themeColor("neutral"),
    },
  ];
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
    (spec.reference_lines?.[side] ?? []).flatMap((line, index) =>
      markOf(
        line,
        `${side}${String(index)}`,
        data[side],
        points?.map((point) => point[side]),
      ),
    );
  return {
    x: marks("x"),
    y: marks("y"),
    ...trendlineOf(spec.trendline, points, data),
  };
}
