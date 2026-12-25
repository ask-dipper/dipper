// Reads a function's tables as the person who runs it, through the same model and access as
// query.run, and checks that a time series has only finished periods and no gaps.
import type { Context } from "../command.ts";
import { membersOf } from "../cube/client.ts";
import type { QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { afterCoverage, coverageOf } from "../query/coverage.ts";
import { everyRow, RANGE_COLUMN, rangeColumns, type RangeRows } from "../query/run.ts";
import { maskFor } from "../surface.ts";
import { axisOf, checkSpacing, finishedRows } from "./periods.ts";
import type { FunctionTable } from "./schema.ts";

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

/** Every table a run asks for. Its asOf is the oldest of theirs, or null when one isn't known. */
export async function readTables(
  context: Context,
  tables: Readonly<Record<string, FunctionTable>>,
): Promise<ReadTables> {
  const mask = await maskFor(context);
  const read = await Promise.all(
    Object.entries(tables).map(async ([name, table]) => ({
      name,
      ...(await readTable(context, name, table)),
    })),
  );
  const times = read.map(({ asOf }) => asOf);
  return {
    sent: Object.fromEntries(
      read.map(({ name, columns, rows }) => [
        name,
        {
          columns: columns.map((column) => ({
            name: column.name,
            title: column.title,
            type: column.type === "geo" ? "string" : column.type,
          })),
          // A function's answer reaches the AI model, so what the model may not see never goes in.
          values: columns.map((column) => rows.map((row) => maskedCell(mask, row[column.name]))),
        },
      ]),
    ),
    columns: new Map(read.flatMap(({ columns }) => columns.map((each) => [each.name, each]))),
    warnings: [...new Set(read.flatMap(({ warnings }) => warnings))],
    asOf: times.includes(null)
      ? null
      : (times.toSorted((a, b) => (a !== null && b !== null && a < b ? -1 : 1))[0] ?? null),
  };
}

function maskedCell(mask: (value: string) => string, value: Row[string] | undefined): Row[string] {
  return typeof value === "string" ? mask(value) : (value ?? null);
}

async function readTable(context: Context, name: string, table: FunctionTable) {
  const { query } = table;
  const asOf = await coverageOf(context, membersOf(query));
  const read = afterCoverage(context, asOf);
  // A rollup has its own build, so which of its periods are finished isn't known.
  const freshRows = read.context.cube.freshRows ?? { usedRollup: false };
  const ranges = await everyRow(
    query,
    { ...read.context, cube: { ...read.context.cube, freshRows } },
    TABLE_ROWS,
  );
  if (ranges.some(({ result }) => result.truncated)) {
    throw new CommandError(
      "invalid_input",
      `${name} has more than ${TABLE_ROWS.toLocaleString("en-US")} rows. Group it more coarsely, filter it, or give the query a limit.`,
    );
  }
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
