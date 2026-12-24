import {
  DateRangeValue,
  inputsRead,
  filterLeaves,
  matchesColumn,
  parseRef,
  type App,
  type DatasetResult,
  COMPARISON,
  type ChartData,
  type ChartSeries,
} from "@dipper/core/browser";
import { Value } from "typebox/value";
import type { Inputs } from "../../api.ts";
import type { BarSelection } from "@dipper/agent/browser";
import { columnLabel, formatNumber } from "../../data/format.ts";
import { datesLabel } from "../../data/periods.ts";

type Dataset = NonNullable<App["datasets"]>[string];

type Category = NonNullable<BarSelection["categories"]>[number];
type Bucket = NonNullable<BarSelection["bucket"]>;
type Rows = Readonly<DatasetResult["current"]["rows"]>;

/** Dataset results do not report concrete dates for filter values from date input bounds. */
export function chartCanSelect(cube: Dataset): boolean {
  return (
    cube.source === "derived" ||
    !filterLeaves(cube.filters).some(
      ({ values }) => values?.some((value) => parseRef(value)?.bound !== undefined) === true,
    )
  );
}

function movingRange(app: App, inputs: Inputs, name: string) {
  const value = Object.hasOwn(inputs, name) ? inputs[name] : app.inputs?.[name]?.default;
  return Value.Check(DateRangeValue, value) && "unit" in value && !("values" in value)
    ? value
    : undefined;
}

function fixedRange(dates: DatasetResult["current"]["dates"]) {
  const period = dates?.periods[0];
  if (
    dates?.match !== "in" ||
    dates.periods.length !== 1 ||
    typeof period?.first !== "string" ||
    typeof period.last !== "string"
  ) {
    return undefined;
  }
  return { operator: "between", start: period.first, end: period.last };
}

/** The comparison to keep on the fixed dates, with today in it if the filter includes today. */
function comparisonOf({ compare, includeToday }: DateRangeValue) {
  return compare === undefined
    ? {}
    : { compare, ...(includeToday === undefined ? {} : { includeToday }) };
}

// A derived result reports just one upstream period. Never guess which relative
// range it belongs to, or resolve a moving window again when the question is sent.
export function derivedInputs(
  app: App,
  dataset: string,
  inputs: Inputs,
  result: DatasetResult,
): Inputs | undefined {
  const ranges = inputsRead(app.datasets ?? {}, dataset).filter(
    (name) => app.inputs?.[name]?.type === "date_range",
  );
  for (const name of ranges) {
    const value = movingRange(app, inputs, name);
    if (value === undefined) {
      continue;
    }
    const fixed = fixedRange(result.current.dates);
    if (ranges.length !== 1 || fixed === undefined) {
      return undefined;
    }
    return {
      ...inputs,
      [name]: { ...fixed, ...comparisonOf(value) },
    };
  }
  return inputs;
}

interface BarContext {
  readonly app: string;
  readonly component: string;
  readonly dataset: string;
  readonly cube: Dataset;
  readonly inputs: Inputs;
  readonly data: ChartData;
  readonly result: DatasetResult;
}

export function barSelection(
  context: BarContext,
  index: number,
  key: string,
): BarSelection | undefined {
  if (context.data.buckets?.overlapping.has(context.data.rows[index]?.["label"]) === true) {
    return undefined;
  }
  const selected = selectionAt(context, index, key);
  const displayed = displayedAt(context, index, key);
  return selected === undefined || displayed === undefined ? undefined : { ...selected, displayed };
}

/** Which of a dataset's two periods a selection reads, or the date member that sets it. */
export function periodFields(
  cube: Dataset,
  previous: boolean,
): Pick<BarSelection, "derivedPeriod" | "dateMember"> {
  if (cube.source === "derived") {
    return { derivedPeriod: previous ? "comparison" : "current" };
  }
  const dateMember = cube.timeDimension?.dimension;
  return dateMember === undefined ? {} : { dateMember };
}

function selectionAt(context: BarContext, index: number, key: string): BarSelection | undefined {
  const { result, cube } = context;
  const mark = markOf(context, index, key);
  if (mark === undefined || !chartCanSelect(cube)) {
    return undefined;
  }
  const { series, row } = mark;
  const previous = key === series.comparisonKey;
  const period = previous ? result.comparison : result.current;
  const cut = cutOf(context, { index, previous, splitValue: series.splitValue });
  if (period === null || cut === undefined) {
    return undefined;
  }
  return {
    ...periodFields(cube, previous),
    app: context.app,
    component: context.component,
    dataset: context.dataset,
    metric: series.column.name,
    inputs: context.inputs,
    dates: period.dates,
    ...cut,
    label: labelOf(series, row[previous ? `label${COMPARISON}` : "label"], period.dates, cube),
  };
}

/** Resolve both sides from the plotted row. The paired period can have fewer buckets. */
export function pointSelection(
  context: BarContext,
  index: number,
  key: string,
): BarSelection | undefined {
  const selected = selectionAt(context, index, key);
  const mark = markOf(context, index, key);
  if (!selected?.bucket || !mark) {
    return undefined;
  }
  const { row, series } = mark;
  const point = displayedAt(context, index, key);
  if (point === undefined) {
    return undefined;
  }
  const written = formatNumber(point.value, series.column.format, series.format);
  return {
    ...selected,
    label: [
      columnLabel(series.column),
      series.splitValue,
      row[key === series.key ? "label" : `label${COMPARISON}`],
      written,
    ]
      .filter(Boolean)
      .join(" · "),
    point,
  };
}

/** The value the mark shows, with the same mark in the other period when it has one. */
function displayedAt(context: BarContext, index: number, key: string) {
  const mark = markOf(context, index, key);
  const value = mark?.row[key];
  if (mark === undefined || typeof value !== "number") {
    return undefined;
  }
  const { key: own, comparisonKey } = mark.series;
  const other = key === own ? comparisonKey : own;
  const comparison = other === undefined ? undefined : pairedPoint(context, index, other);
  return { value, ...(comparison === undefined ? {} : { comparison }) };
}

function pairedPoint(context: BarContext, index: number, key: string) {
  const pair = selectionAt(context, index, key);
  const value = context.data.rows[index]?.[key];
  return pair !== undefined && typeof value === "number"
    ? { value, dates: pair.dates, ...(pair.bucket === undefined ? {} : { bucket: pair.bucket }) }
    : undefined;
}

function markOf({ data, cube }: BarContext, index: number, key: string) {
  const series = data.series.find((s) => s.key === key || s.comparisonKey === key);
  const row = data.rows[index];
  return series !== undefined &&
    typeof row?.[key] === "number" &&
    (cube.source === "derived" || cube.measures?.includes(series.column.name) === true)
    ? { series, row }
    : undefined;
}

function labelOf(
  series: ChartSeries,
  label: unknown,
  dates: DatasetResult["current"]["dates"],
  cube: Dataset,
): string {
  const period =
    dates === null && (cube.source === "derived" || (cube.filters?.length ?? 0) > 0)
      ? undefined
      : datesLabel(dates);
  return [label, series.splitValue, columnLabel(series.column), period]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" · ");
}

interface Picked {
  readonly index: number;
  readonly previous: boolean;
  readonly splitValue: string | undefined;
}

/** Use the underlying chart buckets, never formatted labels, to constrain the query. */
function cutOf({ cube, data }: BarContext, { index, previous, splitValue }: Picked) {
  const picked = plottedBucket(data, index, previous);
  if (picked === undefined) {
    return undefined;
  }
  const [value, rows] = picked.bucket;
  const split = splitCut(cube, picked.split, splitValue, rows);
  const axis = axisCut(cube, picked.x, value);
  if (split === undefined || axis === undefined) {
    return undefined;
  }
  return { ...axis, ...split, categories: [...axis.categories, ...split.categories] };
}

function plottedBucket({ buckets }: ChartData, index: number, previous: boolean) {
  if (buckets?.x === undefined) {
    return undefined;
  }
  const bucket = (previous ? buckets.previous : buckets.current)[index];
  return bucket === undefined ? undefined : { bucket, x: buckets.x, split: buckets.split };
}

/** A rendered series can collapse different raw values to the same label. Do not guess. */
function splitCut(
  cube: Dataset,
  column: DatasetResult["columns"][number] | undefined,
  label: string | undefined,
  rows: Rows,
) {
  if (column === undefined) {
    return rows.length === 1 ? { categories: [] } : undefined;
  }
  const matches = rows
    .map((row) => row[column.name] ?? null)
    .filter((value) => String(value ?? "–") === label);
  const [value] = matches;
  if (matches.length !== 1 || value === undefined) {
    return undefined;
  }
  return cube.source === "derived"
    ? { categories: [{ member: column.name, value }] }
    : axisCut(cube, column, value);
}

// Derived columns identify output cells, not Cube members or inferred time intervals.
function derivedAxis(x: DatasetResult["columns"][number], value: Category["value"]) {
  if (x.type !== "time") {
    return { categories: [{ member: x.name, value }] };
  }
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? { categories: [], bucket: { member: x.name, granularity: "exact", start: value } }
    : undefined;
}

function axisCut(
  cube: Dataset,
  x: DatasetResult["columns"][number],
  value: Category["value"],
): { categories: Category[]; bucket?: Bucket } | undefined {
  if (cube.source === "derived") {
    return derivedAxis(x, value);
  }
  const date = cube.timeDimension;
  if (x.type === "time" && date?.granularity !== undefined && matchesColumn(x, date.dimension)) {
    return typeof value === "string"
      ? {
          categories: [],
          bucket: { member: date.dimension, granularity: date.granularity, start: value },
        }
      : undefined;
  }
  return cube.dimensions?.includes(x.name) === true
    ? { categories: [{ member: x.name, value }] }
    : undefined;
}
