// A chart's fixed value axis (concept/apps.md#components): the values it draws span, and the
// range its y_axis fixes, alone or shared with the charts in its scale. A chart with no y_axis
// fits its own axis instead, in Bklit.
import { niceYDomain } from "../charts/y-domain-utils.ts";
import { extentOf, type Extent } from "./combo-axes.ts";
import type { ChartSeries } from "./series.ts";

/** The ends a y_axis sets, either or both. */
export interface Ends {
  readonly min?: number | undefined;
  readonly max?: number | undefined;
}

/** Room past the values, as Bklit leaves when it fits an axis, so a bar's top isn't the plot's. */
const HEADROOM = 1.1;

/**
 * The values the chart draws span, and zero, where its bars and areas start. A stack spans its
 * totals below and above zero, and draws no comparison period. Reference lines stay in view.
 */
export function drawnExtent(
  rows: readonly Readonly<Record<string, unknown>>[],
  series: readonly ChartSeries[],
  { stacked, levels }: { stacked: boolean; levels: readonly number[] },
): Extent {
  const keys = stacked
    ? []
    : series.flatMap((s) => (s.comparisonKey === undefined ? [s.key] : [s.key, s.comparisonKey]));
  const values = extentOf(rows, keys);
  const stack = stacked ? stackExtent(rows, series) : { min: 0, max: 0 };
  return {
    min: Math.min(values.min, stack.min, ...levels),
    max: Math.max(values.max, stack.max, ...levels),
  };
}

/** The lowest and highest totals of a stack's bars: of its negative parts, and of its positive. */
function stackExtent(
  rows: readonly Readonly<Record<string, unknown>>[],
  series: readonly ChartSeries[],
): Extent {
  let min = 0;
  let max = 0;
  for (const row of rows) {
    const values = series.map((s) => row[s.key]).filter((v): v is number => typeof v === "number");
    min = Math.min(
      min,
      values.filter((v) => v < 0).reduce((a, b) => a + b, 0),
    );
    max = Math.max(
      max,
      values.filter((v) => v > 0).reduce((a, b) => a + b, 0),
    );
  }
  return { min, max };
}

/** The extent covering all of these, as the charts in one scale share. */
export function unionOf(extents: readonly Extent[]): Extent {
  return {
    min: Math.min(0, ...extents.map(({ min }) => min)),
    max: Math.max(0, ...extents.map(({ max }) => max)),
  };
}

/**
 * The axis' ends: fitted to the extent with headroom and rounded, as Bklit fits one, and then
 * each end the y_axis sets in its place, exactly.
 */
export function fixedDomain({ min, max }: Extent, ends: Ends): [number, number] {
  const fitted = niceYDomain([
    min < 0 ? min * HEADROOM : 0,
    max > 0 ? max * HEADROOM : min < 0 ? 0 : 1,
  ]);
  const low = ends.min ?? fitted[0];
  const high = ends.max ?? fitted[1];
  if (low < high) {
    return [low, high];
  }
  // One end is set past every value, as a max below them all: the other end steps past it.
  const span = Math.abs(fitted[1] - fitted[0]) || 1;
  return ends.min === undefined ? [high - span, high] : [low, low + span];
}
