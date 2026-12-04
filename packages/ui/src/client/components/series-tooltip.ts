// What a series chart's tooltip writes for the hovered bucket: a row for each value the chart
// draws, and a stack's totals.
import type { TooltipRow } from "../charts/tooltip/tooltip-content.tsx";
import { formatNumber } from "../data/format.ts";
import { COMPARISON, type ChartSeries } from "../data/series.ts";
import { totals } from "../data/stack.ts";
import { faded } from "./series-types.tsx";

/** A label that says when its series is read off the right axis. */
export const sided = (label: string, { axis }: ChartSeries): string =>
  axis === "right" ? `${label} (right axis)` : label;

/**
 * A stack's hovered bucket: each segment, their total, and the comparison period's total. Of the
 * segments the chart draws, so the total is the height of what shows.
 */
export function stackRows(
  series: readonly ChartSeries[],
  point: Readonly<Record<string, unknown>>,
): TooltipRow[] {
  const first = series[0];
  if (first === undefined) {
    return [];
  }
  const { current, comparison } = totals(series, point);
  const segments = series.map((s) => valueRow(s.label, s.color, point[s.key], s));
  if (series.length > 1) {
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
