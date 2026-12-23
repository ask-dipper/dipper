// Loads results into a DuckDB connection as named tables, before the SQL runs.
import type { DuckDBConnection } from "@duckdb/node-api";
import { CommandError } from "../errors.ts";
import type { SqlPage } from "../cube/column-page.ts";
import type { Column, QueryResult } from "../cube/schema.ts";
import { quotedName as quoted } from "../warehouse/sql-text.ts";
import { flattened, type Flat } from "./columns.ts";

type TableRows = QueryResult["rows"] | AsyncIterable<SqlPage["rows"]>;

/** Runs a statement that may take a while once it has its turn. */
export type InTurn = (statement: () => Promise<unknown>) => Promise<unknown>;

/** Rows the SQL can read, under the name it reads them by. */
export interface SqlTable {
  readonly name: string;
  readonly result: Omit<QueryResult, "rows"> & { readonly rows: TableRows };
}

export interface LoadedTable {
  readonly name: string;
  readonly columns: readonly Flat[];
}

const INPUT_TYPES: Readonly<Record<Column["type"], string>> = {
  number: "DOUBLE",
  string: "VARCHAR",
  boolean: "BOOLEAN",
  geo: "VARCHAR",
  time: "VARCHAR",
};

/** Rows are appended as text here first, so DuckDB reads the times itself. */
const STAGING = "staging";

/**
 * Checks the tables before any is loaded: each has a name, no two share one (DuckDB ignores case
 * in names), and none is missing rows, since SQL over part of the data gives a wrong answer.
 */
function checkedTables(tables: readonly SqlTable[]): LoadedTable[] {
  const seen = new Set<string>();
  return tables.map(({ name, result }) => {
    const key = name.toLowerCase();
    if (name.trim() === "" || seen.has(key)) {
      throw new CommandError(
        "invalid_input",
        name.trim() === ""
          ? "A table for SQL needs a name."
          : `Two tables for SQL are both named ${name}. Names differ by more than capitals.`,
      );
    }
    seen.add(key);
    if (result.truncated) {
      throw new CommandError(
        "invalid_input",
        `${name} is missing rows, so SQL over them would leave some out. Narrow it, or group it more coarsely.`,
      );
    }
    return { name, columns: flattened(result.columns) };
  });
}

function needsCast({ columns }: LoadedTable): boolean {
  return columns.some(({ column }) => column.type === "time");
}

export async function loadTables(
  connection: DuckDBConnection,
  tables: readonly SqlTable[],
  inTurn: InTurn,
): Promise<LoadedTable[]> {
  const loaded = checkedTables(tables);
  const staging = loaded.some(needsCast);
  if (staging) {
    await connection.run(`CREATE SCHEMA ${STAGING}`);
  }
  for (const [index, table] of loaded.entries()) {
    await load(connection, table, tables[index]?.result.rows ?? [], inTurn);
  }
  if (staging) {
    await connection.run(`DROP SCHEMA ${STAGING}`);
  }
  return loaded;
}

async function load(
  connection: DuckDBConnection,
  table: LoadedTable,
  rows: TableRows,
  inTurn: InTurn,
): Promise<void> {
  const { name, columns } = table;
  // DuckDB has no table without columns, so a result without any has no table.
  if (columns.length === 0) {
    if (!Array.isArray(rows)) {
      throw new CommandError("upstream", "Cube returned rows for SQL without any columns.");
    }
    return;
  }
  // Leave rows in place unless DuckDB needs to read a timestamp from text.
  const staged = needsCast(table);
  const schema = staged ? STAGING : "main";
  const target = staged ? "rows" : name;
  const types = columns.map(({ flat, column }) => `${quoted(flat)} ${INPUT_TYPES[column.type]}`);
  await connection.run(`CREATE TABLE ${schema}.${quoted(target)} (${types.join(", ")})`);
  const { appendRows } = await import("./append.ts");
  const appender = await connection.createAppender(target, schema);
  try {
    if (Array.isArray(rows)) {
      await appendRows(appender, columns, rows);
    } else {
      for await (const page of rows) {
        await appendRows(appender, columns, page);
      }
    }
  } finally {
    appender.closeSync();
  }
  if (!staged) {
    return;
  }
  const cast = columns.map(({ flat, column }) =>
    column.type === "time" ? `CAST(${quoted(flat)} AS TIMESTAMP) AS ${quoted(flat)}` : quoted(flat),
  );
  // Every row is here by now, so a slow Cube never holds up another's turn.
  await inTurn(async () =>
    connection.run(
      `CREATE TABLE main.${quoted(name)} AS SELECT ${cast.join(", ")} FROM ${STAGING}.rows`,
    ),
  );
  await connection.run(`DROP TABLE ${STAGING}.rows`);
}
