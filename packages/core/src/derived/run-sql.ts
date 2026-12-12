// SQL over rows (concept/datasets.md#derived-datasets, #queries): one SELECT, in its own in-memory
// DuckDB that can't read or write files, reach the network, or change its settings. The SQL sees
// only the tables it is given, so the metrics' definitions stay in Cube.
import type { DuckDBConnection } from "@duckdb/node-api";
import { openDuckDB } from "../db/duckdb.ts";
import { CommandError } from "../errors.ts";
import { checkSqlColumns, type PagedQuery } from "../cube/all-rows.ts";
import type { SqlPage } from "../cube/column-page.ts";
import { SQL_ROW_LIMIT, type QueryResult } from "../cube/schema.ts";
import type { SqlParameters } from "./parameters.ts";
import { loadTables, type LoadedTable, type SqlTable } from "./tables.ts";
import { typedNulls } from "./typed-nulls.ts";

export type { SqlParameters } from "./parameters.ts";
export type { SqlTable } from "./tables.ts";

export const TIME_LIMIT_MS = 30_000;

/** Set when the database is made, then locked, so the SQL can't change them back. */
const LOCKED_DOWN = {
  enable_external_access: "false",
  autoinstall_known_extensions: "false",
  autoload_known_extensions: "false",
  memory_limit: "512MB",
  threads: "2",
  max_temp_directory_size: "0B",
  lock_configuration: "true",
};

/** The error for SQL that ran past the limit, whether it was stopped or never got a turn. */
export function tooSlow(timeLimitMs: number, options?: ErrorOptions): CommandError {
  const seconds = String(timeLimitMs / 1000);
  return new CommandError(
    "invalid_input",
    `The SQL took longer than ${seconds} seconds. Simplify it.`,
    options,
  );
}

export interface SqlRun {
  /** One SELECT. It reads the tables by name and the parameters as $name. */
  readonly sql: string;
  readonly tables: readonly SqlTable[];
  readonly parameters?: SqlParameters;
  /** The limit the SQL is told it went past. */
  readonly timeLimitMs?: number;
  /** When earlier runs of one request used some of the limit, the time left of it. */
  readonly timeLeftMs?: number;
}

/**
 * Runs one SELECT over the tables. A table's columns are its member names with dots as
 * underscores, such as sales_net_revenue. A column the SQL leaves under that name goes back to
 * its member name, with its title and format. Returns at most ROW_LIMIT rows, and refuses a
 * result with two columns of one name or with more text than a result holds.
 */
export async function runSqlOver(run: SqlRun): Promise<QueryResult> {
  using resources = new DisposableStack();
  const connection = await openDuckDB(resources, ":memory:", LOCKED_DOWN);
  const tables = await loadTables(connection, run.tables);
  return await select(connection, tables, run);
}

/** Runs one SELECT over a query's rows, as the table `result`. */
export async function runSql(input: QueryResult | PagedQuery, sql: string): Promise<QueryResult> {
  const result =
    "pages" in input
      ? { columns: input.columns, rows: completePages(input), truncated: false }
      : complete(input);
  return runSqlOver({ sql, tables: [{ name: "result", result }] });
}

/** The SELECT starts only after the final page passes the same checks as the first. */
async function* completePages(input: PagedQuery): AsyncGenerator<SqlPage["rows"]> {
  for await (const page of input.pages) {
    checkSqlColumns(input.columns, page);
    yield complete(page).rows;
  }
}

function complete<T extends SqlPage>(input: T): T {
  if (input.truncated) {
    throw new CommandError(
      "invalid_input",
      `The query has more than ${SQL_ROW_LIMIT.toLocaleString("en-US")} rows, so SQL over them would leave some out. Narrow the query, or group it more coarsely.`,
    );
  }
  return input;
}

async function select(
  connection: DuckDBConnection,
  tables: readonly LoadedTable[],
  { sql, parameters = {}, timeLimitMs = TIME_LIMIT_MS, timeLeftMs = timeLimitMs }: SqlRun,
): Promise<QueryResult> {
  const { StatementType } = await import("@duckdb/node-api");
  const { bindParameters } = await import("./parameters.ts");
  const { readResult } = await import("./read.ts");
  const stop = setTimeout(() => {
    connection.interrupt();
  }, timeLeftMs);
  try {
    const statements = await connection.extractStatements(typedNulls(sql, parameters));
    const statement = statements.count === 1 ? await statements.prepare(0) : undefined;
    if (statement?.statementType !== StatementType.SELECT) {
      throw new CommandError("invalid_input", `The SQL must be one SELECT over ${named(tables)}.`);
    }
    bindParameters(statement, parameters);
    return await readResult(
      await statement.stream(),
      tables.map((table) => table.columns),
    );
  } catch (error) {
    throw failure(error, timeLimitMs);
  } finally {
    clearTimeout(stop);
  }
}

function named(tables: readonly LoadedTable[]): string {
  const names = tables.map((table) => table.name).join(", ");
  return tables.length === 1 ? `the table ${names}` : `the tables ${names}`;
}

function failure(error: unknown, timeLimitMs: number): CommandError {
  if (error instanceof CommandError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/interrupt/i.test(message)) {
    return tooSlow(timeLimitMs, { cause: error });
  }
  return new CommandError("invalid_input", message, { cause: error });
}
