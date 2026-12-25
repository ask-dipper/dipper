// Each series' place in a stack, for a chart that draws one. Whether the series stack at all, and
// a stack's totals, are core's, which app.check reads too.
import { stackRow } from "@dipper/charts";
import { stackTotals, type ChartSeries } from "@dipper/core/browser";

/** The suffixes of the keys that say where a series' band starts and ends in a stacked row. */
export const BASE = "_base";
export const TOP = "_top";
/** The suffix under which a 100% stacked row keeps each series' original raw value for tooltips. */
export const RAW = "__raw";

/**
 * The keys of the lowest and highest running totals of a stacked row's whole stack. The value
 * axis is fitted to these, so it holds still when the chart leaves some series out.
 */
export const STACK_LOW = "__stack_low";
export const STACK_HIGH = "__stack_high";

type Row = Readonly<Record<string, unknown>>;

/**
 * A chart's rows with each series' place in the stack beside its value, for a chart that draws
 * the stack itself: stacked the way a stacked bar's segments are. A bucket a series has no value
 * in counts as zero. The stack holds the series in `shown`, which settle onto zero when the
 * chart leaves others out, and each row keeps the ends of the whole stack of `series`. A row that
 * only a layer has, past the chart's last date, holds no stack.
 */
export function stackedRows(
  series: readonly ChartSeries[],
  rows: readonly Row[],
  shown?: readonly ChartSeries[],
): Record<string, unknown>[] {
  const keys = series.map((s) => s.key);
  const drawn = shown?.map((s) => s.key);
  return rows.map((row) => {
    if (!keys.some((key) => key in row)) {
      return { ...row };
    }
    const stacked: Record<string, unknown> = { ...row };
    const visible = stackRow(row, drawn ?? keys, (key, base, top) => {
      stacked[`${key}${BASE}`] = base;
      stacked[`${key}${TOP}`] = top;
    });
    const full = drawn === undefined ? visible : stackRow(row, keys);
    stacked[STACK_LOW] = full.min;
    stacked[STACK_HIGH] = full.max;
    return stacked;
  });
}

/**
 * Normalizes each row's series values to shares of the bucket's full total (in [0, 1]), saving
 * each original raw value under `${key}${RAW}` for tooltips. A bucket whose total is 0 draws at 0.
 */
export function percentRows(
  series: readonly ChartSeries[],
  rows: readonly Row[],
): Record<string, unknown>[] {
  return rows.map((row) => {
    const total = stackTotals(series, row).current ?? 0;
    const next: Record<string, unknown> = { ...row };
    for (const s of series) {
      const value = row[s.key];
      next[`${s.key}${RAW}`] = value;
      next[s.key] = typeof value === "number" ? (total === 0 ? 0 : value / total) : value;
    }
    return next;
  });
}
