// Reads a function's tables as the person who runs it, through the same model and access as
// query.run, and checks that a time series has only finished periods and no gaps.
import type { Context } from "../command.ts";
import { membersOf } from "../cube/client.ts";
import type { QueryResult } from "../cube/schema.ts";
import { tableOf } from "../ai-calls/ask-columns.ts";
import { CommandError } from "../errors.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { everyRow, RANGE_COLUMN, rangeColumns, type RangeRows } from "../query/run.ts";
import { maskFor } from "../surface.ts";
import { axisOf, checkSpacing, finishedRows } from "./periods.ts";
import type { FunctionRows, FunctionTable } from "./schema.ts";

/** The most rows one table may have. More would not fit the sandbox beside pandas. */
const TABLE_ROWS = 200_000;

type Row = QueryResult["rows"][number];

/** A table as the sandbox takes it, a column at a time (dipper_data_core.sandbox.function_run). */
interface Sent {
  readonly columns: { name: string; title: string; type: string }[];
  readonly values: Row[string][][];
}

export interface ReadTables {
  readonly sent: Readonly<Record<string, Sent>>;
  /** The columns as the model describes them, by name, for a result that hands one back. */
  readonly columns: ReadonlyMap<string, QueryResult["columns"][number]>;
  readonly warnings: string[];
  readonly asOf: string | null;
}

/** Rows the caller has, whose age isn't known. */
function given({ surface }: Context, { rows }: FunctionRows) {
  if (surface.name === "chat") {
    throw new CommandError(
      "invalid_input",
      "Give the table a query instead of typing its rows. A script or a workflow passes rows.",
    );
  }
  return { ...tableOf(rows), warnings: [], asOf: null };
}

/** Every table a run asks for. Its asOf is the oldest of theirs, or null when one isn't known. */
export async function readTables(
  context: Context,
  tables: Readonly<Record<string, FunctionTable | FunctionRows>>,
): Promise<ReadTables> {
  const mask = await maskFor(context);
  const read = await Promise.all(
    Object.entries(tables).map(async ([name, table]) => ({
      name,
      ...("rows" in table ? given(context, table) : await readTable(context, name, table)),
    })),
  );
  const times = read.map(({ asOf }) => asOf);
  return {
    sent: Object.fromEntries(read.map((table) => [table.name, sentTable(table, mask)])),
    columns: columnsOf(read),
    warnings: [...new Set(read.flatMap(({ warnings }) => warnings))],
    asOf: times.includes(null)
      ? null
      : (times.toSorted((a, b) => (a !== null && b !== null && a < b ? -1 : 1))[0] ?? null),
  };
}

/**
 * The rows as the sandbox takes them. `mask` is maskFor's: a function's answer may reach the AI
 * model, so what the model may not see never goes in.
 */
export function sentTable(
  { columns, rows }: Pick<QueryResult, "columns" | "rows">,
  mask: (value: string) => string,
): Sent {
  return {
    columns: columns.map(({ name, title, type }) => ({
      name,
      title,
      type: type === "geo" ? "string" : type,
    })),
    values: columns.map((column) => rows.map((row) => maskedCell(mask, row[column.name]))),
  };
}

/** Every column of the tables by its name, for a result that hands one back. */
export const columnsOf = (tables: readonly Pick<QueryResult, "columns">[]): ReadTables["columns"] =>
  new Map(tables.flatMap(({ columns }) => columns.map((each) => [each.name, each])));

function maskedCell(mask: (value: string) => string, value: Row[string] | undefined): Row[string] {
  return typeof value === "string" ? mask(value) : (value ?? null);
}

/**
 * One table's rows, up to `most`: every one, without added zeros or unfinished periods. A caller that
 * wants to know whether its rows came from a rollup is told (query/coverage.ts).
 */
export async function readTable(
  context: Context,
  name: string,
  table: FunctionTable,
  most = TABLE_ROWS,
): Promise<Pick<ReadTables, "warnings" | "asOf"> & Pick<QueryResult, "columns" | "rows">> {
  const { query } = table;
  const asOf = await coverageOf(context, membersOf(query));
  const read = afterCoverage(context, asOf);
  // A rollup has its own build, so which of its periods are finished isn't known.
  const freshRows = read.context.cube.freshRows ?? { usedRollup: false };
  const cube = { ...read.context.cube, freshRows };
  const ranges = await wholeRanges(name, query, { ...read.context, cube }, most);
  tellRollup(context, freshRows.usedRollup);
  const until = asOf === null ? context.now() : new Date(asOf);
  const checked = ranges.map((range) =>
    checkedRange(range, {
      name,
      table,
      usedRollup: freshRows.usedRollup,
      // Nothing after the data's own cutoff is finished, whatever today's date.
      context: until < context.now() ? { ...context, now: () => until } : context,
    }),
  );
  const [first] = ranges;
  const compared = first?.label !== undefined;
  const limited =
    query.limit === undefined
      ? []
      : ["A query has a row limit, so this describes only the rows within it."];
  return {
    columns: compared ? rangeColumns(first.result) : (first?.result.columns ?? []),
    rows: checked.flatMap(({ rows }) => rows),
    warnings: [...checked.flatMap(({ warnings }) => warnings), ...limited],
    asOf: freshRows.usedRollup ? null : read.asOf,
  };
}

/** The caller's connection may be waiting to hear of a rollup too, and this read used its own. */
function tellRollup({ cube: { freshRows } }: Context, used: boolean): void {
  if (used && freshRows !== undefined) {
    freshRows.usedRollup = true;
  }
}

async function wholeRanges(
  name: string,
  query: FunctionTable["query"],
  context: Context,
  most: number,
): Promise<RangeRows[]> {
  const ranges = await everyRow(query, context, most);
  if (ranges.some(({ result }) => result.truncated)) {
    throw new CommandError(
      "invalid_input",
      `${name} has more than ${most.toLocaleString("en-US")} rows. Group it more coarsely, filter it, or give the query a limit.`,
    );
  }
  return ranges;
}

function checkedRange(
  { query, range, label, result }: RangeRows,
  asked: {
    readonly name: string;
    readonly table: FunctionTable;
    readonly usedRollup: boolean;
    readonly context: Context;
  },
): { rows: Row[]; warnings: string[] } {
  const axis = axisOf(query);
  const labelled = (rows: Row[]): Row[] =>
    label === undefined ? rows : rows.map((row) => ({ ...row, [RANGE_COLUMN]: label }));
  if (axis === undefined) {
    return { rows: labelled(result.rows), warnings: [] };
  }
  if (asked.table.includeIncomplete === true) {
    return {
      rows: labelled(result.rows),
      warnings: ["Unfinished periods were included, which can make the latest one look low."],
    };
  }
  if (asked.usedRollup) {
    throw new CommandError(
      "invalid_input",
      `${asked.name} used a separately built summary, so Dipper can't tell which periods are finished. Set includeIncomplete to true only if unfinished ones are fine.`,
    );
  }
  const finished = finishedRows(result.rows, { axis, range, context: asked.context });
  if ((query.dimensions ?? []).length === 0 && query.ungrouped !== true) {
    checkSpacing(finished.rows, axis, asked.name);
  }
  return { rows: labelled(finished.rows), warnings: finished.warnings };
}
