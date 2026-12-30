// SQL over rows (concept/datasets.md#derived-datasets, #queries): one SELECT, in its own in-memory
// DuckDB that can't read or write files, reach the network, or change its settings. The SQL sees
// only the tables it is given, so the metrics' definitions stay in Cube.
import type { SqlParameters } from "@dipper/contracts";
import type { DuckDBConnection } from "@duckdb/node-api";
import { openDuckDB } from "../db/duckdb.ts";
import { CommandError } from "../errors.ts";
import { createGate } from "../gate.ts";
import { callerStopped } from "../in-turn.ts";
import { checkSqlColumns, SQL_READ_TIME_LIMIT_MS, type PagedQuery } from "../cube/all-rows.ts";
import type { SqlPage } from "../cube/column-page.ts";
import { SQL_ROW_LIMIT, type QueryResult } from "../cube/schema.ts";
import type { CallContext } from "../calls/caller.ts";
import { ACCEPTED, acceptedIn } from "../past-limit.ts";
import { sqlTime, TIME_LIMIT_MS, tooSlow, type SqlTime } from "./sql-time.ts";
import { loadTables, type LoadedTable, type SqlTable } from "./tables.ts";
import { typedNulls } from "./typed-nulls.ts";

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

/**
 * How many runs read their rows from Cube a page at a time, each holding a database meanwhile. It
 * is half the databases below, so slow reads never keep out SQL whose rows are here already. A
 * wait may outlast the longest read, so a run behind one gets its turn and isn't refused.
 */
const reads = createGate({
  name: "sql reads",
  onMain: true,
  slots: 3,
  perOwner: 2,
  waitingPerOwner: 32,
  waiting: 128,
  waitMs: SQL_READ_TIME_LIMIT_MS + 60_000,
});

/**
 * How many databases are open, which bounds their memory. A run takes one of these, loads its
 * tables, and only then waits for a statement below, so slow rows from Cube hold up no statement.
 */
const databases = createGate({
  name: "sql databases",
  onMain: true,
  slots: 6,
  perOwner: 3,
  waitingPerOwner: 32,
  waiting: 128,
  waitMs: 60_000,
});

/**
 * How many slow statements run: each SELECT, and the reading of dates from text before it. Each
 * blocks one of the four threads that Node also reads files on, so one is left for those. One
 * person never has all three, so another's SQL needn't wait for theirs to end. Only runs with a
 * database wait here, so the line never fills.
 */
const statements = createGate({
  name: "sql statements",
  onMain: true,
  slots: 3,
  perOwner: 2,
  waitingPerOwner: 8,
  waiting: 64,
  waitMs: 60_000,
});

/**
 * SQL a person accepted past the usual limits, one run at a time, so it never holds more than one of
 * the places above.
 */
const longer = createGate({
  name: "long sql",
  onMain: true,
  slots: 1,
  perOwner: 1,
  waitingPerOwner: 32,
  waiting: 64,
  waitMs: ACCEPTED.queryMs,
});

/** Whom SQL runs for, so it takes its turn among theirs and stops when they stop waiting. */
export interface SqlCaller {
  /** The person's email. */
  readonly owner: string;
  readonly signal: AbortSignal | undefined;
  /** Whether the person accepted that it goes past the usual limits. */
  readonly accepted?: boolean;
}

export const sqlCallerOf = (context: CallContext): SqlCaller => ({
  owner: context.person.email,
  signal: context.signal,
  accepted: acceptedIn(context),
});

/** How long the caller's SQL may run. */
export const sqlLimitMs = ({ accepted }: Pick<SqlCaller, "accepted">): number =>
  accepted === true ? ACCEPTED.queryMs : TIME_LIMIT_MS;

export interface SqlRun {
  /** One SELECT. It reads the tables by name and the parameters as $name. */
  readonly sql: string;
  readonly tables: readonly SqlTable[];
  readonly parameters?: SqlParameters;
  /** The time limit, when one request's runs share it. */
  readonly time?: SqlTime;
  /** The most rows it returns, when not ROW_LIMIT, for a file that holds them all. */
  readonly most?: number;
}

/**
 * Runs one SELECT over the tables. A table's columns are its member names with dots as
 * underscores, such as sales_net_revenue. A column the SQL leaves under that name goes back to
 * its member name, with its title and format. Returns at most run.most rows, and refuses a
 * result with two columns of one name or with more text than a result holds.
 */
export async function runSqlOver(run: SqlRun, caller: SqlCaller): Promise<QueryResult> {
  const { owner, signal } = caller;
  const inDatabase = async () =>
    databases.run(owner, signal, async () => {
      using resources = new DisposableStack();
      const connection = await openDuckDB(resources, ":memory:", LOCKED_DOWN);
      const tables = await loadTables(connection, run.tables, async (statement) =>
        statements.run(owner, signal, statement),
      );
      return await statements.run(owner, signal, async () =>
        select(connection, tables, { time: sqlTime(sqlLimitMs(caller)), ...run }, signal),
      );
    });
  const paged = run.tables.some(({ result }) => !Array.isArray(result.rows));
  const inTurn = async () => (paged ? reads.run(owner, signal, inDatabase) : inDatabase());
  return caller.accepted === true ? longer.run(owner, signal, inTurn) : inTurn();
}

/** Runs one SELECT over a query's rows, as the table `result`. */
export async function runSql(
  input: QueryResult | PagedQuery,
  sql: string,
  caller: SqlCaller,
): Promise<QueryResult> {
  const result =
    "pages" in input
      ? { columns: input.columns, rows: completePages(input), truncated: false }
      : complete(input);
  return runSqlOver({ sql, tables: [{ name: "result", result }] }, caller);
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

/**
 * Stops the connection's statement when its time is up, or when its caller stops waiting, since
 * others want its slot. Returns what to call once the statement has settled.
 */
function interruptAfter(
  connection: DuckDBConnection,
  leftMs: number,
  signal: AbortSignal | undefined,
): () => void {
  const interrupt = () => {
    connection.interrupt();
    clearTimeout(timer);
    // DuckDB forgets an interrupt that comes just before the statement starts.
    timer = setTimeout(interrupt, 100);
  };
  let timer = setTimeout(interrupt, leftMs);
  signal?.addEventListener("abort", interrupt, { once: true });
  return () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", interrupt);
  };
}

async function select(
  connection: DuckDBConnection,
  tables: readonly LoadedTable[],
  { sql, parameters = {}, time, most }: SqlRun & { readonly time: SqlTime },
  signal: AbortSignal | undefined,
): Promise<QueryResult> {
  const { StatementType } = await import("@duckdb/node-api");
  const { bindParameters } = await import("./parameters.ts");
  const { readResult } = await import("./read.ts");
  return time.spend(async (leftMs) => {
    const settled = interruptAfter(connection, leftMs, signal);
    try {
      const extracted = await connection.extractStatements(typedNulls(sql, parameters));
      const statement = extracted.count === 1 ? await extracted.prepare(0) : undefined;
      if (statement?.statementType !== StatementType.SELECT) {
        throw new CommandError(
          "invalid_input",
          `The SQL must be one SELECT over ${named(tables)}.`,
        );
      }
      bindParameters(statement, parameters);
      return await readResult(await statement.stream(), tables, sql, most);
    } catch (error) {
      throw signal?.aborted === true ? callerStopped(signal.reason) : failure(error, time.limitMs);
    } finally {
      settled();
    }
  });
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
