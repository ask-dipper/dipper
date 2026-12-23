// What a series chart's tooltip writes for the hovered bucket: a row for each value the chart
// draws, and a stack's stackTotals.
import { COMPARISON, type ChartSeries, stackTotals } from "@dipper/core/browser";
import type { TooltipRow } from "@dipper/charts";
import { formatNumber } from "../data/format.ts";
import { RAW } from "../data/stack.ts";
import { faded } from "./series-types.tsx";

/** A label that says when its series is read off the right axis. */
export const sided = (label: string, { axis }: ChartSeries): string =>
  axis === "right" ? `${label} (right axis)` : label;

/**
 * A stack's hovered bucket: each segment, their total, and the comparison period's total. Of the
 * segments the chart draws, so the total is the height of what shows. When `percentAll` is set
 * (for a 100% stacked chart), each segment writes `<share> (<raw>)` and Total / comparison Total
 * show the full bucket's raw totals across all series.
 */
export function stackRows(
  series: readonly ChartSeries[],
  point: Readonly<Record<string, unknown>>,
  percentAll?: readonly ChartSeries[],
): TooltipRow[] {
  if (percentAll !== undefined) {
    return percentStackRows(series, point, percentAll);
  }
  const first = series[0];
  if (first === undefined) {
    return [];
  }
  const { current, comparison } = stackTotals(series, point);
  const segments = series.map((s) => valueRow(s.label, s.color, point[s.key], s));
  if (series.length > 1) {
    segments.push(valueRow("Total", TOTAL, current, first));
  }
  if (comparison !== undefined) {
    segments.push(valueRow(comparedLabel("Total", point), TOTAL, comparison, first));
  }
  return segments;
}

function percentRow(series: ChartSeries, point: Readonly<Record<string, unknown>>): TooltipRow {
  const share = point[series.key];
  const raw = point[`${series.key}${RAW}`];
  const written =
    typeof share === "number" && typeof raw === "number"
      ? `${formatNumber(share, "percent")} (${formatNumber(raw, series.column.format, series.format)})`
      : "–";
  return { label: series.label, color: series.color, value: written };
}

function percentStackRows(
  shown: readonly ChartSeries[],
  point: Readonly<Record<string, unknown>>,
  all: readonly ChartSeries[],
): TooltipRow[] {
  const first = shown[0] ?? all[0];
  if (first === undefined) {
    return [];
  }
  const { current, comparison } = stackTotals(all, point, RAW);
  const segments = shown.map((s) => percentRow(s, point));
  if (all.length > 1) {
    segments.push(valueRow("Total", TOTAL, current, first));
  }
  if (comparison !== undefined) {
    segments.push(valueRow(comparedLabel("Total", point), TOTAL, comparison, first));
  }
  return segments;
}

/** A total has no color of its own. */
const TOTAL = "transparent";

/** A comparison value's label: the series' with its own bucket's date. */
function comparedLabel(label: string, point: Readonly<Record<string, unknown>>): string {
  const period = point[`label${COMPARISON}`];
  return `${label} (${typeof period === "string" && period !== "" ? period : "–"})`;
}

/**
 * The hovered bucket's values, each comparison value with its own bucket's date, less the ones
 * the chart leaves out, by their legend keys.
 */
export function tooltipRows(
  series: readonly ChartSeries[],
  point: Readonly<Record<string, unknown>>,
  hidden: ReadonlySet<string> = NONE,
): TooltipRow[] {
  return series.flatMap((s) => {
    const row = valueRow(sided(s.label, s), s.color, point[s.key], s);
    const current = hidden.has(s.key) ? [] : [row];
    if (s.comparisonKey === undefined || hidden.has(s.comparisonKey)) {
      return current;
    }
    const label = sided(comparedLabel(s.label, point), s);
    return [...current, valueRow(label, faded(s.color), point[s.comparisonKey], s)];
  });
}

const NONE: ReadonlySet<string> = new Set();

/** A value in the tooltip as its series writes numbers, or a dash for none. */
export function valueRow(
  label: string,
  color: string,
  value: unknown,
  series: ChartSeries,
): TooltipRow {
  const written =
    typeof value === "number" ? formatNumber(value, series.column.format, series.format) : "–";
  return { label, color, value: written };
}
