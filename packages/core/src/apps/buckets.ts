// Adds the time buckets Cube leaves out because no rows fall in them, so charts, tables, and
// exports show every bucket, and a comparison lines up with the current period bucket by bucket.
// Counts and sums over no rows are 0 everywhere, as in a total for a period with no orders.
import type { Column, QueryResult } from "../cube/schema.ts";
import { addUnits, startOf, type Unit, type Weekday } from "../dates/calendar.ts";
import { addMinutes, isSubDay, minutesOf, type SubDay } from "../dates/grain.ts";
import { periodOf, type Period, type Resolved } from "../dates/resolve.ts";
import type { CubeDataset } from "@dipper/contracts";

type Row = QueryResult["rows"][number];

/** Aggregations that are 0 over no rows. Other measures, such as an average, have no value. */
const ZERO_WHEN_EMPTY = new Set(["count", "countDistinct", "countDistinctApprox", "sum"]);

/** The most rows filling may make, as for any dataset, so a span of centuries stays usable. */
const MAX_ROWS = 50_000;

/** Counts and sums Cube answers null for, as over no rows, as 0, the same as in a filled bucket. */
export function zeroEmptySums(result: QueryResult): QueryResult {
  const names = result.columns
    .filter(({ aggType }) => ZERO_WHEN_EMPTY.has(aggType ?? ""))
    .map(({ name }) => name);
  const zeroed = (row: Row): Row => ({
    ...row,
    ...Object.fromEntries(names.map((name) => [name, row[name] ?? 0])),
  });
  return { ...result, rows: result.rows.map(zeroed) };
}

/** The client's week start, and its clock time now, as Cube writes a bucket. */
export interface BucketCalendar {
  readonly weekStart: Weekday;
  /** Buckets shorter than a day stop here, so the rest of today isn't drawn as 0. */
  readonly clock?: string;
}

/**
 * Adds a row for each bucket of the dates that has none, for every combination of the other
 * dimensions' values in Cube's rows, and sorts the rows by bucket. A dataset with an order or a
 * limit, dates that leave periods out or check for empty dates, a reply with rows left out, and
 * one that would grow past MAX_ROWS keep Cube's rows as they are.
 */
export function fillBuckets(
  dataset: CubeDataset,
  dates: Resolved | null,
  result: QueryResult,
  calendar: BucketCalendar,
): QueryResult {
  const time = dataset.timeDimension;
  const periods = periodsOf(dataset, dates);
  // Filling a reply with rows left out would show 0 where there are rows.
  if (time?.granularity === undefined || periods === undefined || result.truncated) {
    return result;
  }
  const grain = time.granularity;
  const column = `${time.dimension}.${grain}`;
  const startOfBucket = isSubDay(grain) ? minuteOf : dayOf;
  const seen = result.rows.flatMap((row) => startOfBucket(row[column]) ?? []).toSorted();
  const starts = isSubDay(grain)
    ? bucketTimes(periods, seen, grain, calendar.clock)
    : bucketDays(periods, seen, grain, calendar.weekStart);
  const missing = missingRows(result, { column, starts, startOfBucket }, dataset.dimensions ?? []);
  if (missing === undefined) {
    return result;
  }
  const rows = [...result.rows, ...missing].toSorted((a, b) =>
    compareStarts(startOfBucket(a[column]), startOfBucket(b[column])),
  );
  return { ...result, rows };
}

/** The periods to fill, or undefined for none. Without dates, Cube's rows set both ends. */
function periodsOf(dataset: CubeDataset, dates: Resolved | null): Period[] | undefined {
  if (dataset.order !== undefined || dataset.limit !== undefined) {
    return undefined;
  }
  if (dates === null) {
    return [{ first: null, last: null }];
  }
  return dates.match === "in" ? dates.spans.map(periodOf) : undefined;
}

/** The first day of each bucket the periods touch. An open end stops at Cube's first or last. */
function bucketDays(
  periods: readonly Period[],
  seen: readonly string[],
  unit: Unit,
  weekStart: Weekday,
): string[] {
  const days = new Set<string>();
  for (const period of periods) {
    const first = period.first ?? seen[0];
    const last = period.last ?? seen.at(-1);
    if (first !== undefined && last !== undefined) {
      let day = startOf(first, unit, weekStart);
      for (; day <= last && days.size <= MAX_ROWS; day = addUnits(day, 1, unit)) {
        days.add(day);
      }
    }
  }
  return [...days];
}

/**
 * The start of each bucket shorter than a day in the periods, to the minute, such as
 * 2026-11-14T13:30. An open end stops at Cube's first or last, and every period stops at the
 * clock, or at Cube's last bucket when that is later. Each day has every bucket of a 24-hour day,
 * so the hour a daylight saving change skips shows as empty.
 */
function bucketTimes(
  periods: readonly Period[],
  seen: readonly string[],
  grain: SubDay,
  clock: string | undefined,
): string[] {
  const minutes = minutesOf(grain) ?? 1;
  const stop = latest(clock?.slice(0, MINUTE), seen.at(-1));
  const times = new Set<string>();
  for (const period of periods) {
    const first = period.first === null ? seen[0] : `${period.first}T00:00`;
    const last = earliest(period.last === null ? seen.at(-1) : `${period.last}T23:59`, stop);
    if (first !== undefined && last !== undefined) {
      let time = first;
      for (; time <= last && times.size <= MAX_ROWS; time = addMinutes(time, minutes)) {
        times.add(time);
      }
    }
  }
  return [...times];
}

/** The later of two times. Without a clock there is no stop. */
function latest(clock: string | undefined, seen: string | undefined): string | undefined {
  return clock !== undefined && seen !== undefined && seen > clock ? seen : clock;
}

function earliest(a: string | undefined, b: string | undefined): string | undefined {
  return a !== undefined && b !== undefined && b < a ? b : a;
}

interface Missing {
  readonly column: string;
  /** Each bucket's start, as startOfBucket reads it. */
  readonly starts: readonly string[];
  readonly startOfBucket: (bucket: Row[string] | undefined) => string | null;
}

/**
 * A row for each bucket that has none for a combination of the other dimensions' values, or
 * undefined when there would be more than MAX_ROWS rows in all.
 */
function missingRows(
  result: QueryResult,
  { column, starts, startOfBucket }: Missing,
  dimensions: readonly string[],
): Row[] | undefined {
  const valuesOf = (row: Row): Row =>
    Object.fromEntries(dimensions.map((name) => [name, row[name] ?? null]));
  const keyOf = (start: string | null, row: Row): string => JSON.stringify([start, valuesOf(row)]);
  const present = new Set(result.rows.map((row) => keyOf(startOfBucket(row[column]), row)));
  const distinct = new Map(result.rows.map((row) => [keyOf(null, row), valuesOf(row)]));
  const combinations = dimensions.length === 0 ? [{}] : [...distinct.values()];
  if (starts.length * combinations.length > MAX_ROWS) {
    return undefined;
  }
  // Cube's format for a bucket, such as 2026-02-23T00:00:00.000.
  const written = (start: string): string =>
    `${start}${start.length === DAY ? "T00:00" : ""}:00.000`;
  return starts.flatMap((start) =>
    combinations
      .filter((values) => !present.has(keyOf(start, values)))
      .map((values) => emptyRow(result.columns, { ...values, [column]: written(start) })),
  );
}

/** A row with the known values, and every measure as it is over no rows. */
function emptyRow(columns: readonly Column[], known: Row): Row {
  const empty = columns.map(({ name, aggType }): [string, 0 | null] => [
    name,
    ZERO_WHEN_EMPTY.has(aggType ?? "") ? 0 : null,
  ]);
  return { ...Object.fromEntries(empty), ...known };
}

/** The lengths of a day such as 2026-02-23 and of a minute such as 2026-02-23T13:30. */
const DAY = 10;
const MINUTE = 16;

function dayOf(bucket: Row[string] | undefined): string | null {
  return typeof bucket === "string" ? bucket.slice(0, DAY) : null;
}

function minuteOf(bucket: Row[string] | undefined): string | null {
  return typeof bucket === "string" ? bucket.slice(0, MINUTE) : null;
}

/** Earlier buckets first, and rows with no date last, as Cube sorts them. */
function compareStarts(a: string | null, b: string | null): number {
  return a === null || b === null ? Number(a === null) - Number(b === null) : a.localeCompare(b);
}
