// A line chart's two axes: the measures the chart names in `right` against an axis on the right,
// and its others against the left. Each is fitted to its own lines in round steps, as many as the
// other's, so the two share one grid (data/combo-axes.ts), and each is written as its first
// measure is.
import type { AxisEnds } from "@dipper/core/browser";
import { useMemo, type ReactNode } from "react";
import { Grid } from "@dipper/charts";
import { fittedAxes, rangeOf } from "../data/combo-axes.ts";
import type { ChartData, ChartSeries } from "../data/series.ts";
import { domainsOf, LEFT, RIGHT, sideAxis } from "./two-axes.tsx";

/** A chart's value axes: the one of every series chart, or a line chart's two. */
export interface ValueAxes {
  /** Each axis' ends as Bklit takes them, by the axis' name. None when Bklit fits the axis. */
  readonly domains: Record<string, [number, number]>;
  /** The grid the axes share. */
  readonly grid: ReactNode;
  /** The left axis, then the right when there is one. */
  readonly axes: ReactNode[];
  /** The series as drawn: one is on the right axis only when the chart has two. */
  readonly series: readonly ChartSeries[];
}

/** A series' values in each row: its own, and its comparison period's. */
const keysOf = (series: readonly ChartSeries[]): string[] =>
  series.flatMap(({ key, comparisonKey }) =>
    comparisonKey === undefined ? [key] : [key, comparisonKey],
  );

/**
 * The chart's two axes, when it is a line chart with a series on each. Undefined otherwise: the
 * chart then has the one axis of every series chart.
 */
export function useTwoAxes(
  lines: boolean,
  data: ChartData,
  yAxis?: AxisEnds,
  rightAxis?: AxisEnds,
): ValueAxes | undefined {
  return useMemo(() => {
    const right = data.series.filter((series) => series.axis === RIGHT);
    const left = data.series.filter((series) => series.axis !== RIGHT);
    if (!lines || right.length === 0 || left.length === 0) {
      return undefined;
    }
    const aligned = fittedAxes(
      rangeOf(data.rows, keysOf(left)),
      rangeOf(data.rows, keysOf(right)),
      { left: yAxis, right: rightAxis },
    );
    return {
      domains: domainsOf(aligned),
      grid: <Grid key="grid" horizontal rowTickValues={aligned.left.ticks} />,
      axes: [sideAxis(left[0], LEFT, aligned.left), sideAxis(right[0], RIGHT, aligned.right)],
      series: data.series,
    };
  }, [lines, data, yAxis, rightAxis]);
}
