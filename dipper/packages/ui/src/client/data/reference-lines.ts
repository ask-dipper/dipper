// A chart's reference lines as it draws them (concept/apps.md#reference-lines): each line's level,
// color, and text. An average or a median is worked out from the values the chart draws for the
// current period, one line for each series, or one of a stack's totals.
import {
  levelOf,
  type ReferenceLine,
  type ReferenceLines,
  type ThemeColor,
} from "@dipper/core/browser";
import { formatNumber } from "./format.ts";
import type { ChartData, ChartSeries } from "./series.ts";
import { totals } from "./stack.ts";

export interface ReferenceMark {
  readonly key: string;
  /** Where the line sits on the y axis. */
  readonly value: number;
  /** What the line's end says, such as Target $50,000. */
  readonly text: string;
  /** What the line is, in full, for a person who hovers its text. */
  readonly hint: string;
  readonly color: string;
}

/** What the chart drew the lines over. */
interface Drawn {
  /** True when rows are missing past the row limit, so an average would be of part of the data. */
  readonly truncated: boolean;
  /** True when the series are stacked, so the chart's heights are its buckets' totals. */
  readonly stacked: boolean;
}

type Computed = Extract<ReferenceLine, { how: unknown }>;

export const themeColor = (color: ThemeColor): string => `var(--theme-${color})`;

export const NAMES = { average: "Average", median: "Median" } as const;

const numbers = (values: readonly unknown[]): number[] =>
  values.filter((value) => typeof value === "number");

/** A value as the series writes its numbers. */
const written = (value: number, series: ChartSeries | undefined): string =>
  series === undefined ? String(value) : formatNumber(value, series.column.format, series.format);

type Preset = Exclude<ReferenceLine, Computed>;

/**
 * A preset line's mark, on a series chart and on either axis of a scatter plot: its label, then
 * its value as the axis writes numbers.
 */
export function presetMark(line: Preset, key: string, value: string): ReferenceMark {
  const text = line.label === undefined ? value : `${line.label} ${value}`;
  return { key, value: line.value, text, hint: text, color: themeColor(line.color ?? "neutral") };
}

/** An average's or a median's mark over the values, or none when there are no values. */
export function computedMark(
  line: Pick<Computed, "how" | "label">,
  key: string,
  values: readonly number[],
  { write, of }: { readonly write: (value: number) => string; readonly of: string },
): ReferenceMark[] {
  const level = levelOf(line.how, values);
  if (level === null) {
    return [];
  }
  const name = NAMES[line.how];
  const value = write(level);
  return [
    {
      key,
      value: level,
      text: `${line.label ?? name} ${value}`,
      hint: `${name} of ${of}: ${value}`,
      color: themeColor("neutral"),
    },
  ];
}

function ofTotals(line: Computed, key: string, data: ChartData): ReferenceMark[] {
  const values = numbers(data.rows.map((row) => totals(data.series, row).current));
  return computedMark(line, `${key}-total`, values, {
    write: (value) => written(value, data.series[0]),
    of: "the totals",
  });
}

function ofSeries(line: Computed, key: string, data: ChartData): ReferenceMark[] {
  const drawn = data.series.filter((s) => line.of === undefined || s.column.name === line.of);
  return drawn.flatMap((series) => {
    const values = numbers(data.rows.map((row) => row[series.key]));
    const write = (value: number): string => written(value, series);
    const marks = computedMark(line, `${key}-${series.key}`, values, { write, of: series.label });
    return marks.map((mark) => ({
      ...mark,
      // Several lines each say only their value: their colors say whose they are.
      text: drawn.length === 1 ? mark.text : write(mark.value),
      color: series.color,
    }));
  });
}

/** The lines the chart draws, in the order it sets them. */
export function referenceMarks(
  lines: ReferenceLines | undefined,
  data: ChartData,
  { truncated, stacked }: Drawn,
): ReferenceMark[] {
  return (lines ?? []).flatMap((line, index) => {
    const key = String(index);
    if (!("how" in line)) {
      // The axis is the first series', so a level on it is written as that series' numbers are.
      return [presetMark(line, key, written(line.value, data.series[0]))];
    }
    if (truncated) {
      return [];
    }
    return stacked ? ofTotals(line, key, data) : ofSeries(line, key, data);
  });
}
