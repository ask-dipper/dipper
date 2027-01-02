// The one check on every table a function gets: periods still going are left out, by the client's
// calendar, and a series with a missing one is refused (concept/functions.md#time-series).
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { addDays, addUnits, todayIn, Unit } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";

export interface Axis {
  readonly column: string;
  readonly unit: Unit;
}

/** The query's periods, or undefined when it has no time dimension with a granularity. */
export function axisOf(query: CubeQuery): Axis | undefined {
  const times = (query.timeDimensions ?? []).filter((time) => time.granularity !== undefined);
  const [time] = times;
  if (time === undefined) {
    return undefined;
  }
  if (times.length > 1) {
    throw new CommandError("invalid_input", "Give one time dimension a granularity, not several.");
  }
  const granularity = time.granularity ?? "";
  const unit = granularity.startsWith("week") ? "week" : granularity;
  // Hours and the like have no calendar to check them against.
  return Value.Check(Unit, unit) ? { column: `${time.dimension}.${granularity}`, unit } : undefined;
}

type Range = string | readonly [string, string] | undefined;

/** The rows of finished periods, and what to say of the ones left out. */
export function finishedRows(
  rows: QueryResult["rows"],
  {
    axis,
    range,
    context,
  }: { readonly axis: Axis; readonly range: Range; readonly context: Context },
): { rows: QueryResult["rows"]; warnings: string[] } {
  if (axis.unit !== "day" && typeof range === "string") {
    throw new CommandError(
      "invalid_input",
      "Use explicit [from, to] dates so Dipper can tell which periods are finished, or set includeIncomplete to true.",
    );
  }
  const today = todayIn(context.timezone, context.now());
  const kept = rows.filter((row) => isComplete(dayOf(row, axis.column), axis.unit, today, range));
  return {
    rows: kept,
    warnings: kept.length < rows.length ? ["Unfinished periods were left out."] : [],
  };
}

function dayOf(row: QueryResult["rows"][number], column: string): string {
  const value = row[column];
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) {
    throw new CommandError("upstream", "Cube returned an invalid period.");
  }
  return value.slice(0, 10);
}

/** Says which periods are missing, rather than let a function read a gap as neighbors. */
export function checkSpacing(rows: QueryResult["rows"], axis: Axis, table: string): void {
  const days = rows.map((row) => dayOf(row, axis.column)).toSorted();
  const missing: string[] = [];
  let next = days[0];
  for (const day of days) {
    while (next !== undefined && next < day) {
      missing.push(next);
      next = addUnits(next, 1, axis.unit);
    }
    next = addUnits(day, 1, axis.unit);
  }
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${table} has no row for ${periods(missing, axis.unit)}. A period has no row when nothing matches the filters, which is not the same as a zero, so Dipper doesn't fill it in. Use a longer period that has data every time, or change the filters.`,
    );
  }
}

const SHOWN = 5;

/** "3 day periods: 2026-11-03, 2026-11-05, 2026-11-07", naming the first few of many. */
function periods(days: readonly string[], unit: Unit): string {
  const more = days.length - SHOWN;
  const named = days.slice(0, SHOWN).join(", ");
  const count = `${String(days.length)} ${unit} ${days.length === 1 ? "period" : "periods"}`;
  return `${count}: ${named}${more > 0 ? `, and ${String(more)} more` : ""}`;
}

function isComplete(day: string, unit: Unit, today: string, range: Range): boolean {
  if (addUnits(day, 1, unit) > today) {
    return false;
  }
  if (range === undefined || typeof range === "string") {
    return true;
  }
  return day >= firstDay(range[0]) && addUnits(day, 1, unit) <= dayAfter(range[1]);
}

/** Where a range starts: its day, when it starts with the day, or else the time it was given. */
const firstDay = (from: string): string =>
  /^\d{4}-\d{2}-\d{2}[T ]00:00(?::00(?:\.0+)?)?$/.test(from) ? from.slice(0, 10) : from;

/** The day after a range that ends with a whole day, or else the time it was given. */
const dayAfter = (to: string): string =>
  /^\d{4}-\d{2}-\d{2}(?:[T ]23:59:59(?:\.9+)?)?$/.test(to) ? addDays(to.slice(0, 10), 1) : to;
