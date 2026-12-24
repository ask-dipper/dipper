// Whether a chart's series can be stacked, and a stack's totals. A stack says its segments add up
// to its height, which only sums and counts do: an average or a rate by channel has no total.
import { stackProblem } from "@dipper/contracts";
import type { ChartSeries } from "./series.ts";

export type Stack =
  { readonly stacked: true } | { readonly stacked: false; readonly reason: string };

/** Whether the series stack, or why they are drawn side by side instead. */
export function stackOf(series: readonly ChartSeries[]): Stack {
  const reason = stackProblem(
    series.map((s) => s.column),
    series.some((s) => s.splitValue !== undefined),
  );
  return reason === undefined ? { stacked: true } : { stacked: false, reason };
}

export interface StackTotals {
  /** Null where no segment has a value. */
  readonly current: number | null;
  /** The comparison period's total, when the series have one. */
  readonly comparison?: number | null;
}

/** The numbers' sum, or null when there are none. */
function sum(values: readonly unknown[]): number | null {
  const numbers = values.filter((value) => typeof value === "number");
  return numbers.length === 0 ? null : numbers.reduce((total, value) => total + value, 0);
}

/** The totals of one bucket's segments: a chart row's, as the tooltip shows them. */
export function stackTotals(
  series: readonly ChartSeries[],
  point: Readonly<Record<string, unknown>>,
  suffix = "",
): StackTotals {
  const current = sum(series.map((s) => point[`${s.key}${suffix}`]));
  const compared = series.flatMap((s) => s.comparisonKey ?? []);
  return compared.length === 0
    ? { current }
    : { current, comparison: sum(compared.map((key) => point[key])) };
}
