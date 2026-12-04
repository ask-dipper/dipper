// Turns a dataset's result into a combo chart's rows: each measure it draws as bars and each it
// draws as a line is one series, over the same buckets as a series chart (series.ts). It draws the
// current period only, and no dimension splits it.
import type { DatasetResult, Formats, Stroke } from "@dipper/core/browser";
import { chartData, type ChartData, type ChartSeries, type SeriesColors } from "./series.ts";

type SlotMap = Parameters<typeof chartData>[2];

export interface ComboSpec extends Formats {
  readonly x?: string | undefined;
  readonly bars: readonly string[];
  readonly lines: readonly string[];
  /** Names the chart sets for its measures, by field name, in place of the model's. */
  readonly labels?: Readonly<Record<string, string>> | undefined;
  /** Palette slots the chart sets for single measures, by field name. */
  readonly colors?: SeriesColors | undefined;
  /** The lines the chart draws dashed or dotted, by field name. */
  readonly strokes?: Readonly<Record<string, Stroke>> | undefined;
}

export interface ComboData extends ChartData {
  /** The series drawn as bars, on the left axis. */
  readonly bars: readonly ChartSeries[];
  /** The series drawn as lines, on the right axis. */
  readonly lines: readonly ChartSeries[];
}

/** The combo chart as a series chart names its measures: its bars, then its lines. */
export const seriesSpecOf = <S extends ComboSpec>(
  spec: S,
): S & { readonly y: readonly string[] } => ({ ...spec, y: [...spec.bars, ...spec.lines] });

/** Null means use a table: the chart is too large, or a second dimension splits its measures. */
export function comboData(
  spec: ComboSpec,
  result: DatasetResult,
  slotMap: SlotMap,
  grouping?: readonly string[],
): ComboData | null {
  const data = chartData(seriesSpecOf(spec), { ...result, comparison: null }, slotMap, grouping);
  if (data === null || data.series.some((s) => s.splitValue !== undefined)) {
    return null;
  }
  const bars = data.series.filter((s) => spec.bars.includes(s.column.name));
  return { ...data, bars, lines: data.series.filter((s) => !bars.includes(s)) };
}
