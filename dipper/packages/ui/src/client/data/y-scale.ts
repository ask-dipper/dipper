// A chart's fixed value axis (concept/apps.md#components): the values it draws span, and the
// range its y_axis fixes, alone or shared with the charts in its scale. A chart with no y_axis
// fits its own axis instead, in Bklit.
import type { ChartSeries } from "@dipper/core/browser";
import { extentOf, niceYDomain, stackExtent, type Extent } from "@dipper/charts";

/** The ends a y_axis sets, either or both. */
interface Ends {
  readonly min?: number | undefined;
  readonly max?: number | undefined;
}

/** What a chart contributes to a scale: the values it draws and the ends it sets. */
export interface ScaleMember extends Ends {
  readonly scale?: string;
  readonly extent: Extent;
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
  const keys = series.flatMap(({ key, comparisonKey }) =>
    stacked || comparisonKey === undefined ? [key] : [key, comparisonKey],
  );
  const { min, max } = stacked ? stackExtent(rows, keys) : extentOf(rows, keys);
  return { min: Math.min(min, ...levels), max: Math.max(max, ...levels) };
}

/** Each chart covers the whole scale. Any chart in it can set either end for them all. */
export function sharedDomain(own: ScaleMember, members: readonly ScaleMember[]): [number, number] {
  let { min, max } = own;
  let { min: low, max: high } = own.extent;
  for (const member of members) {
    min ??= member.min;
    max ??= member.max;
    low = Math.min(low, member.extent.min);
    high = Math.max(high, member.extent.max);
  }
  return fixedDomain({ min: low, max: high }, { min, max });
}

/**
 * The axis' ends: fitted to the extent with headroom and rounded, as Bklit fits one, and then
 * each end the y_axis sets in its place, exactly.
 */
function fixedDomain({ min, max }: Extent, ends: Ends): [number, number] {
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
