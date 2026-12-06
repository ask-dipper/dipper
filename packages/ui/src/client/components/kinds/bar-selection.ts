import {
  filterLeaves,
  matchesColumn,
  parseRef,
  type App,
  type DatasetResult,
} from "@dipper/core/browser";
import type { Inputs } from "../../api.ts";
import type { BarSelection } from "@dipper/agent/browser";
import { columnLabel } from "../../data/format.ts";
import { datesLabel } from "../../data/periods.ts";
import { COMPARISON, type ChartData, type ChartSeries } from "../../data/series.ts";

type Cube = Exclude<NonNullable<App["datasets"]>[string], { source: "derived" }>;

type Category = NonNullable<BarSelection["categories"]>[number];
type Bucket = NonNullable<BarSelection["bucket"]>;
type Rows = Readonly<DatasetResult["current"]["rows"]>;

/** Dataset results do not report concrete dates for filter values from date input bounds. */
export function chartCanSelect(cube: Cube): boolean {
  return !filterLeaves(cube.filters).some(
    ({ values }) => values?.some((value) => parseRef(value)?.bound !== undefined) === true,
  );
}

interface BarContext {
  readonly app: string;
  readonly component: string;
  readonly dataset: string;
  readonly cube: Cube;
  readonly inputs: Inputs;
  readonly data: ChartData;
  readonly result: DatasetResult;
}

export function barSelection(
  context: BarContext,
  index: number,
  key: string,
): BarSelection | undefined {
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
  const dateMember = cube.timeDimension?.dimension;
  return {
    app: context.app,
    component: context.component,
    dataset: context.dataset,
    metric: series.column.name,
    inputs: context.inputs,
    dates: period.dates,
    ...(dateMember === undefined ? {} : { dateMember }),
    ...cut,
    label: labelOf(series, row[previous ? `label${COMPARISON}` : "label"], period.dates, cube),
  };
}

function markOf({ data, cube }: BarContext, index: number, key: string) {
  const series = data.series.find((s) => s.key === key || s.comparisonKey === key);
  const row = data.rows[index];
  return series !== undefined &&
    typeof row?.[key] === "number" &&
    cube.measures?.includes(series.column.name) === true
    ? { series, row }
    : undefined;
}

function labelOf(
  series: ChartSeries,
  label: unknown,
  dates: DatasetResult["current"]["dates"],
  cube: Cube,
): string {
  const period = dates === null && (cube.filters?.length ?? 0) > 0 ? undefined : datesLabel(dates);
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

function plottedBucket({ buckets, rows }: ChartData, index: number, previous: boolean) {
  if (buckets?.x === undefined || buckets.overlapping.has(rows[index]?.["label"])) {
    return undefined;
  }
  const bucket = (previous ? buckets.previous : buckets.current)[index];
  return bucket === undefined ? undefined : { bucket, x: buckets.x, split: buckets.split };
}

/** A rendered series can collapse different raw values to the same label. Do not guess. */
function splitCut(
  cube: Cube,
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
  return matches.length === 1 && value !== undefined ? axisCut(cube, column, value) : undefined;
}

function axisCut(
  cube: Cube,
  x: DatasetResult["columns"][number],
  value: Category["value"],
): { categories: Category[]; bucket?: Bucket } | undefined {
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
