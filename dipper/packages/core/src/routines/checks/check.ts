// A routine's check (concept/alerts.md#the-check): its query, or a copied dataset that SQL or a saved
// function works out, then one SELECT over the rows, which
// answers with one row that says whether its condition is met. It runs as the person in
// the context, so their groups decide what it may read.
import { dateParts } from "../../apps/query.ts";
import { runDataset } from "../../apps/run.ts";
import type { Context } from "../../command.ts";
import { membersOf } from "../../cube/client.ts";
import { ROW_LIMIT, type QueryInput, type QueryResult } from "../../cube/schema.ts";
import { runSql } from "../../derived/run-sql.ts";
import { afterCoverage, coverageOf } from "../../query/coverage.ts";
import { runQuery } from "../../query/run.ts";
import { todayIn } from "../../dates/calendar.ts";
import { membersRead, resolveDates, type DatasetResult } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";
import { TRIGGERED } from "./preset.ts";
import { dataUntil } from "./new-data.ts";
import type { CheckData, CheckQuery, CheckReads, Finding } from "./schema.ts";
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

export type Check = CheckReads & {
  readonly sql: string;
  /** Set when new data makes it true. */
  readonly newData?: unknown;
};

/** Every Cube member the check's rows come from, through each dataset it copied. */
export function checkMembers({ query, data }: CheckReads): string[] {
  return data === undefined
    ? query === undefined
      ? []
      : membersOf(query)
    : membersRead(data.datasets, data.dataset);
}

/** The copied dataset's rows, run as an app would run it for the person. */
export async function readData(
  context: Context,
  { dataset, datasets, inputs }: CheckData,
): Promise<QueryResult & Pick<DatasetResult, "ungoverned">> {
  const app = { id: "alert", title: "Alert", datasets, layout: [], ...(inputs && { inputs }) };
  const { columns, current, ungoverned } = await runDataset(context, { app, dataset, inputs: {} });
  const { rows, truncated } = current;
  return { columns, rows, truncated, ...(ungoverned && { ungoverned }) };
}

interface Answer {
  readonly result: QueryResult & Pick<DatasetResult, "ungoverned">;
  readonly asOf: string | null;
}

/** The condition's SELECT over the copied dataset's rows, and how far the data under them went. */
async function answerOver(
  context: Context,
  { data, sql }: { readonly data: CheckData; readonly sql: string },
  covered?: Covered,
): Promise<Answer> {
  const asOf =
    covered === undefined ? await coverageOf(context, checkMembers({ data })) : covered.asOf;
  const read = afterCoverage(context, asOf);
  const { ungoverned, ...rows } = await readData(read.context, data);
  if (rows.truncated) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${data.dataset} has more than ${ROW_LIMIT.toLocaleString("en-US")} rows, so the check would read only some of them. Group it more coarsely.`,
    );
  }
  const { person, signal } = context;
  const result = await runSql(rows, sql, { owner: person.email, signal });
  return { result: { ...result, ...(ungoverned && { ungoverned }) }, asOf: read.asOf };
}

async function answerOf(
  context: Context,
  { query, data, sql }: Check,
  covered?: Covered,
): Promise<Answer> {
  if ((query === undefined) === (data === undefined)) {
    throw new CommandError("invalid_input", "Give the check a query or data, one of the two.");
  }
  if (data !== undefined) {
    return answerOver(context, { data, sql }, covered);
  }
  return runQuery({ ...datedQuery(context, query ?? {}), sql }, context, covered);
}

/** The coverage of what a check reads, for a caller that read it before running the check. */
export interface Covered {
  readonly asOf: string | null;
}

/** The one row the check's SQL gave, and what it says. */
function saidBy(result: QueryResult): Pick<Finding, "row" | "triggered"> {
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
  return { row, triggered };
}

/**
 * Runs the check on current data. Throws a CommandError when the query or the SQL fails, or the
 * SQL returns anything but one row with a boolean `triggered`, which is a failed run. It reads the
 * coverage of what the query reads, unless the caller already did and hands it over. A check on new
 * data goes by that coverage, and not by when a kept answer was worked out, so it fails without one.
 */
export async function runCheck(
  context: Context,
  check: Check,
  known?: Covered,
): Promise<{ readonly result: Finding; readonly asOf: string | null }> {
  const until =
    check.newData === undefined
      ? undefined
      : (known?.asOf ?? (await dataUntil(context, checkMembers(check))));
  const covered = until === undefined ? known : { asOf: until };
  const { result, asOf } = await answerOf(context, check, covered);
  const columns = withLimitFormat(result.columns, check);
  const { ungoverned } = result;
  return {
    result: { ...saidBy(result), columns, ...(ungoverned && { ungoverned }) },
    asOf: until ?? asOf,
  };
}
