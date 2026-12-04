// Keep complete calendar buckets, in the client's time zone, and refuse ambiguous series.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { addDays, addUnits, todayIn, Unit } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";

interface Axis {
  readonly column: string;
  readonly unit: Unit;
}

export function axisOf(query: CubeQuery): Axis | undefined {
  const times = (query.timeDimensions ?? []).filter((time) => time.granularity !== undefined);
  if (times.length === 0) {
    return undefined;
  }
  const time = times[0];
  if (times.length !== 1 || time === undefined || (query.dimensions ?? []).length > 0) {
    throw new CommandError(
      "invalid_input",
      "Statistics needs one row per period; remove extra dimensions.",
    );
  }
  const granularity = time.granularity ?? "";
  const unit = granularity.startsWith("week") ? "week" : granularity;
  if (!Value.Check(Unit, unit)) {
    throw new CommandError(
      "invalid_input",
      "Statistics supports daily, weekly, monthly, quarterly, or yearly periods.",
    );
  }
  return { column: `${time.dimension}.${granularity}`, unit };
}

export function completeRows(
  data: QueryResult,
  query: CubeQuery,
  context: Context,
  includeIncomplete: boolean,
): { rows: QueryResult["rows"]; warnings: string[] } {
  if (data.truncated) {
    throw new CommandError(
      "invalid_input",
      "Statistics needs all rows within the 10,000-row limit. Narrow the query.",
    );
  }
  const axis = axisOf(query);
  if (axis === undefined) {
    return { rows: data.rows, warnings: [] };
  }
  const today = todayIn(context.timezone, context.now());
  const boundary = today;
  const rows = data.rows.toSorted((a, b) =>
    String(a[axis.column]).localeCompare(String(b[axis.column])),
  );
  const range = query.timeDimensions?.[0]?.dateRange;
  checkRange(includeIncomplete, axis.unit, range);
  const complete = includeIncomplete
    ? rows
    : rows.filter((row) => isComplete(dayOf(row, axis.column), axis.unit, boundary, range));
  return {
    rows: complete,
    warnings:
      complete.length < rows.length
        ? ["Unfinished periods were left out."]
        : includeIncomplete
          ? ["Unfinished periods were included, which can make the latest one look low."]
          : [],
  };
}

function dayOf(row: QueryResult["rows"][number], column: string): string {
  const value = row[column];
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) {
    throw new CommandError("upstream", "Cube returned an invalid period.");
  }
  return value.slice(0, 10);
}

/**
 * Do not turn a lag into a different duration by silently dropping missing periods, and say which
 * periods of which query (`label`, such as "The baseline query") are the trouble.
 */
export function checkSpacing(rows: QueryResult["rows"], query: CubeQuery, label: string): void {
  const axis = axisOf(query);
  if (axis === undefined) {
    return;
  }
  const missing: string[] = [];
  const repeated: string[] = [];
  let previous: string | undefined;
  for (const row of rows) {
    const day = dayOf(row, axis.column);
    if (day === previous) {
      repeated.push(day);
    }
    for (
      let gap = previous === undefined ? day : addUnits(previous, 1, axis.unit);
      gap < day;
      gap = addUnits(gap, 1, axis.unit)
    ) {
      missing.push(gap);
    }
    previous = day;
  }
  if (repeated.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${label} has more than one row for ${periods(repeated, axis.unit)}. Statistics needs one row per period.`,
    );
  }
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${label} has no row for ${periods(missing, axis.unit)}. A period has no row when nothing matches the filters, such as a product with no sales, which is not the same as a zero, so Statistics doesn't fill it in. ${ALTERNATIVES}`,
    );
  }
}

/** Name the periods where an analyzed column is empty, which the service would only refuse. */
export function checkValues(
  rows: QueryResult["rows"],
  query: CubeQuery,
  check: { readonly fields: readonly string[]; readonly label: string },
): void {
  const axis = axisOf(query);
  if (axis === undefined) {
    return;
  }
  for (const field of check.fields) {
    const empty = rows
      .filter((row) => (row[field] ?? null) === null)
      .map((row) => dayOf(row, axis.column));
    if (empty.length > 0) {
      throw new CommandError(
        "invalid_input",
        `${check.label} has no value for ${field} in ${periods(empty, axis.unit)}. A rate has no value in a period with nothing to divide by, which is not the same as a zero, so Statistics doesn't fill it in. ${ALTERNATIVES}`,
      );
    }
  }
}

const ALTERNATIVES =
  "Use a longer period that has data every time, which then compares averages of those longer periods, or change the filters.";
const SHOWN = 5;

/** "3 day periods: 2026-11-03, 2026-11-05, 2026-11-07", naming the first few of many. */
function periods(days: readonly string[], unit: Unit): string {
  const more = days.length - SHOWN;
  const named = days.slice(0, SHOWN).join(", ");
  const count = `${String(days.length)} ${unit} ${days.length === 1 ? "period" : "periods"}`;
  return `${count}: ${named}${more > 0 ? `, and ${String(more)} more` : ""}`;
}

/** Candidate weekly/yearly seasons. The service checks whether they are present. */
export function candidateSeasons(query: CubeQuery): number[] {
  switch (axisOf(query)?.unit) {
    case "day":
      return [7, 365];
    case "week":
      return [52];
    case "month":
      return [12];
    case "quarter":
      return [4];
    case "year":
    case undefined:
      return [];
  }
}

function isComplete(
  day: string,
  unit: Unit,
  boundary: string,
  range: string | [string, string] | undefined,
): boolean {
  if (addUnits(day, 1, unit) > boundary) {
    return false;
  }
  if (!Array.isArray(range)) {
    return true;
  }
  return (
    day >= range[0] &&
    addUnits(day, 1, unit) <=
      (/^\d{4}-\d{2}-\d{2}$/.test(range[1]) ? addDays(range[1], 1) : range[1])
  );
}

function checkRange(
  includeIncomplete: boolean,
  unit: Unit,
  range: string | [string, string] | undefined,
): void {
  if (!includeIncomplete && unit !== "day" && typeof range === "string") {
    throw new CommandError(
      "invalid_input",
      "Use explicit [from, to] dates to verify complete non-daily periods, or explicitly include incomplete periods.",
    );
  }
}
