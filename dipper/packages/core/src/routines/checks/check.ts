// A routine's check (concept/alerts.md#the-check): its query, then one SELECT over the rows, which
// answers with one row that says whether its condition is met. It runs as the person in
// the context, so their groups decide what it may read.
import { dateParts } from "../../apps/query.ts";
import type { Context } from "../../command.ts";
import { runQuery } from "../../query/run.ts";
import type { QueryInput } from "../../cube/schema.ts";
import { todayIn } from "../../dates/calendar.ts";
import { resolveDates } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";
import { TRIGGERED } from "./preset.ts";
import type { CheckQuery, Finding } from "./schema.ts";
import { withLimitFormat } from "./values.ts";

/**
 * The query with its date filter worked out for today, in the client's time zone and weeks. One
 * period becomes the time dimension's date range, and anything else becomes filters.
 */
function datedQuery(
  context: Pick<Context, "timezone" | "weekStart" | "now">,
  { dates, ...query }: CheckQuery,
): QueryInput {
  if (dates === undefined) {
    return query;
  }
  const today = todayIn(context.timezone, context.now());
  const resolved = resolveDates(dates.range, today, context.weekStart);
  const { dateRange, filters } = dateParts(dates.dimension, resolved);
  const times = query.timeDimensions ?? [];
  const grouped = times.some((time) => time.dimension === dates.dimension);
  const ranged =
    dateRange === undefined
      ? times
      : grouped
        ? times.map((time) => (time.dimension === dates.dimension ? { ...time, dateRange } : time))
        : [...times, { dimension: dates.dimension, dateRange }];
  return {
    ...query,
    ...(ranged.length === 0 ? {} : { timeDimensions: ranged }),
    ...(filters.length === 0 ? {} : { filters: [...(query.filters ?? []), ...filters] }),
  };
}

export interface Check {
  readonly query: CheckQuery;
  readonly sql: string;
}

/** The coverage of what a check reads, for a caller that read it before running the check. */
export interface Covered {
  readonly asOf: string | null;
}

/**
 * Runs the check on current data. Throws a CommandError when the query or the SQL fails, or the
 * SQL returns anything but one row with a boolean `triggered`, which is a failed run. It reads the
 * coverage of what the query reads, unless the caller already did and hands it over.
 */
export async function runCheck(
  context: Context,
  { query, sql }: Check,
  covered?: Covered,
): Promise<{ readonly result: Finding; readonly asOf: string | null }> {
  const input = { ...datedQuery(context, query), sql };
  const { result, asOf } = await runQuery(input, context, covered);
  const [row] = result.rows;
  if (row === undefined || result.rows.length !== 1) {
    const count = result.truncated ? "more than 10,000" : String(result.rows.length);
    throw new CommandError(
      "invalid_input",
      `The check's SQL must return exactly one row, and it returned ${count}. Aggregate the rows, or pick one with ORDER BY and LIMIT 1.`,
    );
  }
  const triggered = row[TRIGGERED];
  if (typeof triggered !== "boolean") {
    throw new CommandError(
      "invalid_input",
      triggered === undefined
        ? `The check's SQL must return a boolean column named ${TRIGGERED}, such as value > 50000 AS ${TRIGGERED}.`
        : `The check's ${TRIGGERED} column must be true or false, and it is ${triggered === null ? "null" : typeof triggered === "number" ? "a number" : "text"}. A comparison with a missing value is null: use coalesce.`,
    );
  }
  const columns = withLimitFormat(result.columns, { sql, query });
  return { result: { triggered, columns, row }, asOf };
}
