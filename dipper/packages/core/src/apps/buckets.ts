// Adds the time buckets Cube leaves out because no rows fall in them, so charts, tables, and
// exports show every bucket, and a comparison lines up with the current period bucket by bucket.
// Counts and sums over no rows are 0 everywhere, as in a total for a period with no orders.
import type { QueryResult } from "../cube/schema.ts";
import { addUnits, startOf, type Unit, type Weekday } from "../dates/calendar.ts";
import { addMinutes, isSubDay, minutesOf, type Grain, type SubDay } from "../dates/grain.ts";
import {
  periodOf,
  type DatePeriod as Period,
  type Resolved,
  type CubeDataset,
} from "@dipper/contracts";

type Row = QueryResult["rows"][number];

/** Aggregations that are 0 over no rows. Other measures, such as an average, have no value. */
const ZERO_WHEN_EMPTY = new Set(["count", "countDistinct", "countDistinctApprox", "sum"]);

export function zeroWhenEmpty(aggType: string | undefined): boolean {
  return ZERO_WHEN_EMPTY.has(aggType ?? "");
}

/** The most rows filling may make, as for any dataset, so a span of centuries stays usable. */
const MAX_ROWS = 50_000;

/** Counts and sums Cube answers null for, as over no rows, as 0, the same as in a filled bucket. */
export function zeroEmptySums(result: QueryResult): QueryResult {
  const names = result.columns
    .filter(({ aggType }) => zeroWhenEmpty(aggType))
    .map(({ name }) => name);
  if (names.length === 0) {
    return result;
  }
  // SQL can read a million rows. Only copy a row, and the array holding it, on the first change.
  let rows: Row[] | undefined;
  result.rows.forEach((row, index) => {
    let changed: Row | undefined;
    for (const name of names) {
      const value = row[name];
      if (value === null || value === undefined) {
        changed ??= { ...row };
        changed[name] = 0;
      }
    }
    if (changed !== undefined) {
      rows ??= result.rows.slice();
      rows[index] = changed;
    }
  });
  return rows === undefined ? result : { ...result, rows };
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
  const seen = needsBounds(periods, grain)
    ? boundsOf(result.rows, column, startOfBucket)
    : { first: undefined, last: undefined };
  const starts = isSubDay(grain)
    ? bucketTimes(periods, seen, grain, calendar.clock)
    : bucketDays(periods, seen, grain, calendar.weekStart);
  return withMissingRows(result, { column, starts, startOfBucket }, dataset.dimensions ?? []);
}

/** Put empty buckets in date order with Cube's rows, preserving the order within each bucket. */
function withMissingRows(
  result: QueryResult,
  buckets: Missing,
  dimensions: readonly string[],
): QueryResult {
  const missing = missingRows(result, buckets, dimensions);
  if (missing === undefined || (missing.length === 0 && inOrder(result.rows, buckets))) {
    return result;
  }
  const { startOfBucket, column } = buckets;
  const rows = result.rows
    .concat(missing)
    .sort((a, b) => compareStarts(startOfBucket(a[column]), startOfBucket(b[column])));
  return { ...result, rows };
}

interface Bounds {
  readonly first: string | undefined;
  readonly last: string | undefined;
}

/** Only an open range or the cutoff at the clock depends on the ends of Cube's buckets. */
function needsBounds(periods: readonly Period[], grain: Grain): boolean {
  return isSubDay(grain) || periods.some(({ first, last }) => first === null || last === null);
}

function boundsOf(
  rows: readonly Row[],
  column: string,
  startOfBucket: Missing["startOfBucket"],
): Bounds {
  let first: string | undefined;
  let last: string | undefined;
  for (const row of rows) {
    const start = startOfBucket(row[column]);
    if (start !== null) {
      if (first === undefined || start < first) {
        first = start;
      }
      if (last === undefined || start > last) {
        last = start;
      }
    }
  }
  return { first, last };
}

/** Only an unbounded, unordered set of buckets may need gaps filled. */
export function mayFillBuckets(dataset: CubeDataset): boolean {
  return (
    dataset.timeDimension?.granularity !== undefined &&
    dataset.order === undefined &&
    dataset.limit === undefined
  );
}

/** The periods to fill, or undefined for none. Without dates, Cube's rows set both ends. */
function periodsOf(dataset: CubeDataset, dates: Resolved | null): Period[] | undefined {
  if (!mayFillBuckets(dataset)) {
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
  seen: Bounds,
  unit: Unit,
  weekStart: Weekday,
): string[] {
  const days = new Set<string>();
  for (const period of periods) {
    const first = period.first ?? seen.first;
    const last = period.last ?? seen.last;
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
  seen: Bounds,
  grain: SubDay,
  clock: string | undefined,
): string[] {
  const minutes = minutesOf(grain) ?? 1;
  const stop = latest(clock?.slice(0, MINUTE), seen.last);
  const times = new Set<string>();
  for (const period of periods) {
    const first = period.first === null ? seen.first : `${period.first}T00:00`;
    const last = earliest(period.last === null ? seen.last : `${period.last}T23:59`, stop);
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

interface Combination {
  readonly values: Row;
  readonly present: Set<string>;
}

/** A single dimension is already a typed map key. Only a tuple needs encoding. */
function dimensionKey(row: Row, dimensions: readonly string[]): Row[string] {
  const first = dimensions[0];
  if (first === undefined) {
    return null;
  }
  return dimensions.length === 1
    ? (row[first] ?? null)
    : JSON.stringify(dimensions.map((name) => row[name] ?? null));
}

/** Index each set of dimension values once, in Cube's order, with the starts it already has. */
function combinationsOf(
  rows: readonly Row[],
  { column, starts, startOfBucket }: Missing,
  dimensions: readonly string[],
): Combination[] | undefined {
  const groups = new Map<Row[string], Combination>();
  // With no other dimension even an empty result gets one row per bucket.
  if (dimensions.length === 0) {
    groups.set(null, { values: {}, present: new Set() });
  }
  for (const row of rows) {
    const key = dimensionKey(row, dimensions);
    let group = groups.get(key);
    if (group === undefined) {
      if (starts.length * (groups.size + 1) > MAX_ROWS) {
        return undefined;
      }
      const values = Object.fromEntries(dimensions.map((name) => [name, row[name] ?? null]));
      group = { values, present: new Set() };
      groups.set(key, group);
    }
    const start = startOfBucket(row[column]);
    if (start !== null) {
      group.present.add(start);
    }
  }
  return [...groups.values()];
}

/**
 * A row for each bucket that has none for a combination of the other dimensions' values, or
 * undefined when there would be more than MAX_ROWS rows in all.
 */
function missingRows(
  result: QueryResult,
  missing: Missing,
  dimensions: readonly string[],
): Row[] | undefined {
  const { column, starts } = missing;
  if (starts.length === 0) {
    return [];
  }
  if (starts.length > MAX_ROWS) {
    return undefined;
  }
  const combinations = combinationsOf(result.rows, missing, dimensions);
  if (combinations === undefined) {
    return undefined;
  }
  const empty = Object.fromEntries(
    result.columns.map(({ name, aggType }) => [name, zeroWhenEmpty(aggType) ? 0 : null]),
  );
  const rows: Row[] = [];
  for (const start of starts) {
    // Cube's format for a bucket, such as 2026-02-23T00:00:00.000.
    const written = `${start}${start.length === DAY ? "T00:00" : ""}:00.000`;
    for (const { values, present } of combinations) {
      if (!present.has(start)) {
        rows.push({ ...empty, ...values, [column]: written });
      }
    }
  }
  return rows;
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

/** A complete series in date order needs neither a copy nor a sort. */
function inOrder(rows: readonly Row[], { column, startOfBucket }: Missing): boolean {
  let previous: string | null | undefined;
  for (const row of rows) {
    const next = startOfBucket(row[column]);
    if (previous !== undefined && previous !== next && compareStarts(previous, next) > 0) {
      return false;
    }
    previous = next;
  }
  return true;
}

/** Earlier buckets first, and rows with no date last, as Cube sorts them. */
function compareStarts(a: string | null, b: string | null): number {
  return a === null || b === null ? Number(a === null) - Number(b === null) : a.localeCompare(b);
}
