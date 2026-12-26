// Turns a dataset's result into a series chart's rows and series. A dimension other than x
// splits the measure into one series per value; otherwise each y measure is a series. The
// comparison period lines up by bucket order for time axes, and by raw category otherwise.
import {
  columnLabel,
  formatCell,
  namedColumn,
  numberFormatOf,
  type Column,
  type DatasetResult,
  type FormatCell,
  type Formats,
  type NumberFormat,
  type Stroke,
} from "@dipper/contracts";
import { assignSlots } from "../../theme/slots.ts";
import { CHART_CELL_LIMIT, CHART_SERIES_LIMIT } from "../answer.ts";

type Row = DatasetResult["current"]["rows"][number];
type Bucket = readonly [FormatCell, readonly Row[]];
type SlotMap = Readonly<Record<string, Readonly<Record<string, number>>>>;

export interface ChartSeries {
  /** The key of the series' values in each chart row. */
  readonly key: string;
  readonly label: string;
  /** The measure the values come from, for number formats. */
  readonly column: Column;
  /** The format the chart sets for the measure, in place of the model's. */
  readonly format?: NumberFormat | undefined;
  readonly color: string;
  /** Set when the chart draws the series' line dashed or dotted. */
  readonly stroke?: Stroke;
  /** The value of the dimension that splits the measure, when one does. */
  readonly splitValue?: string;
  /** The same series' values in the comparison period, when the dataset has one. */
  readonly comparisonKey?: string;
  /** Set when a line chart draws the series' measure against its right axis. */
  readonly axis?: "right";
  /** Each bar's fill by row, when a bar chart shades its bars by depth (depth.ts). */
  readonly fills?: readonly string[];
}

/** A date a layer marks, and what happened then. */
export interface LayerMarker {
  /** YYYY-MM-DD. */
  readonly day: string;
  readonly text: string;
}

/** A line, a band or marked dates that a chart draws over its series (layers.ts). */
export interface ChartLayer {
  /** The key of the line's values in each chart row, and the start of its band's keys. */
  readonly key: string;
  readonly label: string;
  /** Whether a Python function worked it out, so it isn't governed. */
  readonly ungoverned: boolean;
  readonly color: string;
  /** What its numbers are written as. */
  readonly column: Column;
  readonly format?: ChartSeries["format"];
  readonly line: boolean;
  readonly band: boolean;
  readonly markers: readonly LayerMarker[];
}

export interface ChartData {
  /**
   * One row per bucket: `label`, each series' values, and on a time axis the bucket's `date`.
   * A chart places buckets of any other axis in order, a band each (charts/x-model.ts).
   */
  readonly rows: Record<string, unknown>[];
  readonly series: readonly ChartSeries[];
  /** Raw bucket identity, in plot order, for actions on individual marks. */
  readonly buckets?: {
    readonly x: Column | undefined;
    readonly split: Column | undefined;
    readonly current: readonly Bucket[];
    readonly previous: readonly (Bucket | undefined)[];
    readonly overlapping: ReadonlySet<unknown>;
  };
  /** True when x is a time dimension. */
  readonly time: boolean;
  /**
   * The size of a time axis' buckets, such as week or hour: the last part of Cube's name for the
   * column, such as sales.happened_at.week.
   */
  readonly granularity?: string;
  /** What it draws over its series from other data (layers.ts), when it has any. */
  readonly layers?: readonly ChartLayer[];
  /** What it leaves out of what it was asked to draw, each as a sentence. */
  readonly gaps?: readonly string[];
}

/** The suffix of a comparison value's key, and of its bucket label's key. */
export const COMPARISON = "_cmp";

interface Spec extends Formats {
  readonly x?: string | undefined;
  readonly y: readonly string[];
  /** Names the chart sets for its measures, by field name, in place of the model's. */
  readonly labels?: Readonly<Record<string, string>> | undefined;
  /** The measures a line chart draws against its right axis, by field name. */
  readonly right?: readonly string[] | undefined;
  /** Palette slots the chart sets for single series, by series name. */
  readonly colors?: SeriesColors | undefined;
  /** The lines the chart draws dashed or dotted, by series name. */
  readonly strokes?: Readonly<Record<string, Stroke>> | undefined;
}

/** Palette slots a chart sets for single series, by series name (concept/apps.md#series-styles). */
export type SeriesColors = Readonly<Record<string, number>>;

/** The chart's y measures among the columns, each under the label the chart sets for it. */
export function measuresOf(spec: Spec, columns: readonly Column[]): Column[] {
  return spec.y.flatMap((name) => {
    const column = columns.find((c) => c.name === name);
    const label = spec.labels?.[name];
    if (column === undefined) {
      return [];
    }
    return label === undefined ? column : { ...column, shortTitle: label };
  });
}

/** A time axis' bucket size: the last part of Cube's name for it, such as week. */
function bucketSize(xColumn: Column | undefined): { granularity?: string } {
  const granularity = xColumn?.type === "time" ? xColumn.name.split(".").at(-1) : undefined;
  return granularity === undefined ? {} : { granularity };
}

/** Whether a chart of the result would have time on its x axis. */
export function hasTimeAxis(
  spec: Spec,
  result: DatasetResult,
  grouping?: readonly string[],
): boolean {
  return xOf(spec, result, grouping)?.type === "time";
}

function xOf(spec: Spec, result: DatasetResult, grouping?: readonly string[]): Column | undefined {
  return findX(spec.x, result.columns, dimensionsOf(result, grouping));
}

function dimensionsOf(result: DatasetResult, grouping?: readonly string[]): Column[] {
  if (grouping === undefined) {
    return result.columns.filter((column) => column.type !== "number");
  }
  const columns = new Set(grouping.map((name) => namedColumn(result.columns, name)));
  return result.columns.filter((column) => columns.has(column));
}

/** Current values keep their order and colors; values unique to the comparison follow. */
function splitValuesOf(result: DatasetResult, column: Column): string[] {
  const found = new Set<string>();
  for (const rows of [result.current.rows, result.comparison?.rows ?? []]) {
    for (const row of rows) {
      found.add(String(row[column.name] ?? "–"));
    }
  }
  return [...found];
}

/** App charts supply grouping names; ad hoc charts infer them. Null means use a table. */
export function chartData(
  spec: Spec,
  result: DatasetResult,
  slotMap: SlotMap,
  grouping?: readonly string[],
): ChartData | null {
  const dimensions = dimensionsOf(result, grouping);
  const xColumn = findX(spec.x, result.columns, dimensions);
  const measures = measuresOf(spec, result.columns);
  const split = dimensions.find((c) => c !== xColumn);
  const splitValues = split === undefined ? undefined : splitValuesOf(result, split);
  const time = xColumn?.type === "time";
  const current = buckets(result.current.rows, xColumn, time);
  if (exceedsLimits(measures.length, splitValues, current.length, result.comparison !== null)) {
    return null;
  }
  const series =
    split === undefined
      ? byMeasure(measures, spec.colors)
      : byValue(measures, splitValues ?? [], {
          ...slotMap[split.name],
          ...spec.colors,
        });
  const formatted = series.map((s) => ({
    ...s,
    format: numberFormatOf(spec, s.column.name),
    ...strokeOf(spec.strokes, seriesName(s)),
    ...(spec.right?.includes(s.column.name) === true ? { axis: "right" as const } : {}),
  }));
  const withComparison = result.comparison === null ? formatted : formatted.map(compared);
  const previous = buckets(result.comparison?.rows ?? [], xColumn, time);
  const previousByCategory = new Map(previous.map((bucket) => [bucket[0], bucket]));
  const aligned = current.map(([x], index) => (time ? previous[index] : previousByCategory.get(x)));
  const rows = current.map(([x, bucketRows], index) => ({
    ...(time ? { date: new Date(String(x ?? "")) } : {}),
    label: xColumn === undefined ? "" : formatCell(x, xColumn),
    ...values(withComparison, bucketRows, split, ""),
    ...comparisonValues(withComparison, aligned[index], xColumn, split),
  }));
  return {
    rows,
    series: withComparison,
    time,
    ...bucketSize(xColumn),
    buckets: {
      x: xColumn,
      split,
      current,
      previous: aligned,
      overlapping: overlappingLabels(rows),
    },
  };
}

/** Bars use the display label as their band key. Marks in the same band cannot be distinguished. */
function overlappingLabels(rows: readonly { label: string }[]): ReadonlySet<unknown> {
  const seen = new Set<string>();
  const overlaps = new Set<string>();
  for (const { label } of rows) {
    if (seen.has(label)) {
      overlaps.add(label);
    }
    seen.add(label);
  }
  return overlaps;
}

function exceedsLimits(
  measures: number,
  splitValues: readonly string[] | undefined,
  bucketCount: number,
  comparison: boolean,
): boolean {
  const count = measures * (splitValues?.length ?? 1) * (comparison ? 2 : 1);
  return count > CHART_SERIES_LIMIT || bucketCount * count > CHART_CELL_LIMIT;
}

function findX(
  x: string | undefined,
  columns: readonly Column[],
  dimensions: readonly Column[],
): Column | undefined {
  if (x !== undefined) {
    return namedColumn(columns, x);
  }
  return dimensions.find((c) => c.type === "time") ?? dimensions[0];
}

export const colorOf = (slot: number | "other"): string => `var(--chart-${String(slot)})`;

/**
 * The name a chart sets a series' color and stroke by (concept/apps.md#series-styles): the value
 * of the dimension that splits the chart, or with no split its measure's field.
 */
export const seriesName = (series: Pick<ChartSeries, "column" | "splitValue">): string =>
  series.splitValue ?? series.column.name;

/**
 * Stable identity of a series for legend state across in-place data changes: its measure, its
 * split value (or label when unsplit), and whether it is the comparison period.
 */
export const seriesLegendId = (
  series: Pick<ChartSeries, "column" | "splitValue" | "label">,
  comparison = false,
): string => JSON.stringify([series.column.name, series.splitValue ?? series.label, comparison]);

/** The stroke the chart sets for the series, read so that a name every object has finds none. */
function strokeOf(strokes: Spec["strokes"], name: string): { stroke?: Stroke } {
  const stroke = strokes !== undefined && Object.hasOwn(strokes, name) ? strokes[name] : undefined;
  return stroke === undefined ? {} : { stroke };
}

/** One series per measure. Those the chart sets a color for keep it, and the rest take the slots left. */
function byMeasure(measures: readonly Column[], colors: SeriesColors = {}): ChartSeries[] {
  const { series } = assignSlots(
    measures.map((m) => m.name),
    colors,
  );
  return measures.map((column, i) => ({
    key: `s${String(i)}`,
    label: columnLabel(column),
    column,
    color: colorOf(series[i]?.slot ?? "other"),
  }));
}

/**
 * One series per value of the split dimension and measure, colored by value: by the chart's own
 * colors, then the client's for the dimension (colors.yaml), then the slots left.
 */
function byValue(
  measures: readonly Column[],
  splitValues: readonly string[],
  slots: SeriesColors,
): ChartSeries[] {
  const { series } = assignSlots(splitValues, slots);
  return series.flatMap(({ value, slot }, v) =>
    measures.map((column, m) => ({
      key: `s${String(v)}_${String(m)}`,
      label: measures.length === 1 ? value : `${value} · ${columnLabel(column)}`,
      column,
      color: colorOf(slot),
      splitValue: value,
    })),
  );
}

function compared(series: ChartSeries): ChartSeries {
  return { ...series, comparisonKey: `${series.key}${COMPARISON}` };
}

/** Rows grouped by x, in time order on a time axis and in the dataset's order otherwise. */
function buckets(
  rows: readonly Row[],
  x: Column | undefined,
  time: boolean,
): [FormatCell, Row[]][] {
  if (x === undefined) {
    return rows.length === 0 ? [] : [["", [...rows]]];
  }
  const grouped = Map.groupBy(rows, (row) => row[x.name] ?? null);
  const entries = [...grouped.entries()];
  return time
    ? entries.toSorted(([a], [b]) => String(a ?? "").localeCompare(String(b ?? "")))
    : entries;
}

function values(
  series: readonly ChartSeries[],
  rows: readonly Row[],
  split: Column | undefined,
  suffix: string,
): Record<string, unknown> {
  return Object.fromEntries(
    series.map((s) => {
      const row = rows.find(
        (r) => split === undefined || String(r[split.name] ?? "–") === s.splitValue,
      );
      return [`${s.key}${suffix}`, row?.[s.column.name] ?? null];
    }),
  );
}

function comparisonValues(
  series: readonly ChartSeries[],
  bucket: Bucket | undefined,
  x: Column | undefined,
  split: Column | undefined,
): Record<string, unknown> {
  if (bucket === undefined || series[0]?.comparisonKey === undefined) {
    return {};
  }
  const [value, rows] = bucket;
  return {
    [`label${COMPARISON}`]: x === undefined ? "" : formatCell(value, x),
    ...values(series, rows, split, COMPARISON),
  };
}
