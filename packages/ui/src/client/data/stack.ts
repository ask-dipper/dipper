// Whether a chart's series can be stacked, a stack's totals, and each series' place in it. A
// stack says its segments add up to its height, which only sums and counts do: an average or a
// rate by channel has no total.
import { stackOffsetsOf } from "../charts/stack-offsets.ts";
import { columnLabel } from "./format.ts";
import type { ChartSeries } from "./series.ts";

/** The suffixes of the keys that say where a series' band starts and ends in a stacked row. */
export const BASE = "_base";
export const TOP = "_top";

/**
 * The keys of the lowest and highest running totals of a stacked row's whole stack. The value
 * axis is fitted to these, so it holds still when the chart leaves some series out.
 */
export const STACK_LOW = "__stack_low";
export const STACK_HIGH = "__stack_high";

type Row = Readonly<Record<string, unknown>>;

/** Each of these series' ends in a row's stack, by key: where its band starts and where it ends. */
function bandsOf(row: Row, keys: readonly string[]): [string, { base: number; top: number }][] {
  const offsets = stackOffsetsOf(row, keys);
  return keys.map((key) => {
    const base = offsets.get(key) ?? 0;
    const value = row[key];
    return [key, { base, top: base + (typeof value === "number" ? value : 0) }];
  });
}

/**
 * A chart's rows with each series' place in the stack beside its value, for a chart that draws
 * the stack itself: stacked the way a stacked bar's segments are. A bucket a series has no value
 * in counts as zero. The stack holds the series in `shown`, which settle onto zero when the
 * chart leaves others out, and each row keeps the ends of the whole stack of `series`.
 */
export function stackedRows(
  series: readonly ChartSeries[],
  rows: readonly Row[],
  shown: readonly ChartSeries[] = series,
): Record<string, unknown>[] {
  const keys = series.map((s) => s.key);
  const drawn = shown.map((s) => s.key);
  return rows.map((row) => {
    const tops = bandsOf(row, keys).map(([, { top }]) => top);
    const stacked: Record<string, unknown> = {
      ...row,
      [STACK_LOW]: Math.min(0, ...tops),
      [STACK_HIGH]: Math.max(0, ...tops),
    };
    for (const [key, { base, top }] of bandsOf(row, drawn)) {
      stacked[`${key}${BASE}`] = base;
      stacked[`${key}${TOP}`] = top;
    }
    return stacked;
  });
}

export type Stack =
  { readonly stacked: true } | { readonly stacked: false; readonly reason: string };

/** The model's aggregations whose parts add up. A distinct count's don't: its parts overlap. */
const ADDITIVE = new Set(["sum", "count"]);

/** Whether the series stack, or why they are drawn side by side instead. */
export function stackOf(series: readonly ChartSeries[]): Stack {
  const loose = series.find((s) => !ADDITIVE.has(s.column.aggType ?? ""));
  if (loose !== undefined) {
    const label = columnLabel(loose.column);
    return {
      stacked: false,
      reason: `Not stacked: ${label} isn't a sum or a count, so its parts don't add up.`,
    };
  }
  const measures = new Set(series.map((s) => s.column.name));
  if (measures.size > 1 && series.some((s) => s.splitValue !== undefined)) {
    return {
      stacked: false,
      reason: "Not stacked: a stack holds one measure for each value it splits by.",
    };
  }
  return { stacked: true };
}

export interface Totals {
  /** Null where no segment has a value. */
  readonly current: number | null;
  /** The comparison period's total, when the series have one. */
  readonly comparison?: number | null;
}

function sum(values: readonly unknown[]): number | null {
  const numbers = values.filter((value) => typeof value === "number");
  return numbers.length === 0 ? null : numbers.reduce((total, value) => total + value, 0);
}

/** The totals of one bucket's segments: a chart row's, as the tooltip shows them. */
export function totals(
  series: readonly ChartSeries[],
  point: Readonly<Record<string, unknown>>,
): Totals {
  const current = sum(series.map((s) => point[s.key]));
  const compared = series.flatMap((s) => s.comparisonKey ?? []);
  return compared.length === 0
    ? { current }
    : { current, comparison: sum(compared.map((key) => point[key])) };
}
