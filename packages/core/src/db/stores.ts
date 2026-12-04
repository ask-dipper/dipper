// Opens the stores a surface hands to commands: in the stack's Postgres, or in memory where there
// is no database. The only module in core that knows the Postgres driver.
import { Pool, type PoolClient } from "pg";
import { sqlAlerts } from "../alerts/sql.ts";
import { memoryAlerts } from "../alerts/store.ts";
import { memoryFeedback, sqlFeedback } from "../feedback/feedback.ts";
import { memoryHomeMetrics, sqlHomeMetrics } from "../home/metrics.ts";
import { memoryPins, sqlPins } from "../home/pins.ts";
import { sqlRoutines } from "../routines/sql.ts";
import { memoryRoutines } from "../routines/store.ts";
import { memoryLedger, memoryUsage } from "../usage/memory.ts";
import { sqlLedger, sqlUsage } from "../usage/sql.ts";
import { usageLog, type UsageStore } from "../usage/store.ts";
import type { Queries, Sql } from "./sql.ts";
import { checkSchema, updateSchema } from "./tables.ts";
import type { OpenStores, Stores } from "./types.ts";

export type { OpenStores, Stores } from "./types.ts";

/** How long a process waits for Postgres before it gives up on a connection. */
const CONNECT_MS = 5000;

/** Told of a failure nothing waits on: a usage write, or a dropped idle connection. */
type Report = (error: unknown) => void;

/**
 * A small pool on the database. pg reports a dropped idle connection, such as when Postgres
 * restarts, as an error on the pool, and with no listener Node would stop the process.
 */
export function postgres(
  databaseUrl: string,
  report: Report,
): Sql & { readonly close: () => Promise<void> } {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 4,
    connectionTimeoutMillis: CONNECT_MS,
  });
  pool.on("error", report);
  return {
    query: async (text, values) => pool.query(text, values === undefined ? [] : [...values]),
    transaction: async (work) => inTransaction(await pool.connect(), work, report),
    close: async () => pool.end(),
  };
}

/**
 * Runs the work on one connection between BEGIN and COMMIT, then gives the connection back. A
 * connection whose rollback failed is closed instead, since its state is unknown.
 */
async function inTransaction<T>(
  client: PoolClient,
  work: (tx: Queries) => Promise<T>,
  report: Report,
): Promise<T> {
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work({
      query: async (text, values) => client.query(text, values === undefined ? [] : [...values]),
    });
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollback) {
      report(rollback);
      broken = rollback instanceof Error ? rollback : new Error(String(rollback));
    }
    throw error;
  } finally {
    client.release(broken);
  }
}

/** The tables behind a surface's stores. */
type DomainStores = Omit<Stores, "usage" | "homeMirror"> & { readonly usage: UsageStore };

function opened(
  { usage, ...rest }: DomainStores,
  options: { readonly report: Report; readonly close?: () => Promise<void> },
): OpenStores {
  const log = usageLog(usage, options.report);
  return {
    usage: log,
    ...rest,
    rollUp: usage.rollUp,
    settled: log.settled,
    close: async () => {
      await log.settled();
      await options.close?.();
    },
  };
}

/** Stores that last as long as the process, for a web server with no database, and for tests. */
export function memoryStores(report: Report): OpenStores {
  return opened(
    {
      usage: memoryUsage(),
      pins: memoryPins(),
      homeChoices: memoryHomeMetrics(),
      ledger: memoryLedger(),
      feedback: memoryFeedback(),
      alerts: memoryAlerts(),
      routines: memoryRoutines(),
    },
    { report },
  );
}

/** How a process opens the stores over a database. */
export interface DatabaseOptions {
  /**
   * Whether to apply the schema changes the database lacks (changes.ts). The web server does,
   * once as it starts. The CLI opens the stores for each command, so it only checks that the
   * database isn't behind.
   */
  readonly makeTables?: boolean;
}

/**
 * Stores over the database. Rejects if it can't be reached, or is behind the code and isn't to
 * update it, or can't update it, having let go of the database.
 */
export async function sqlStores(
  sql: Sql & { readonly close: () => Promise<void> },
  report: Report,
  { makeTables = false }: DatabaseOptions = {},
): Promise<OpenStores> {
  try {
    await (makeTables ? updateSchema(sql) : checkSchema(sql));
  } catch (error) {
    await sql.close();
    throw error;
  }
  return opened(
    {
      usage: sqlUsage(sql),
      pins: sqlPins(sql),
      homeChoices: sqlHomeMetrics(sql),
      ledger: sqlLedger(sql),
      feedback: sqlFeedback(sql),
      alerts: sqlAlerts(sql),
      routines: sqlRoutines(sql),
    },
    { report, close: sql.close },
  );
}

/** Stores in the stack's Postgres, the database sign-in uses (sqlStores). */
export async function postgresStores(
  databaseUrl: string,
  report: Report,
  options: DatabaseOptions = {},
): Promise<OpenStores> {
  return sqlStores(postgres(databaseUrl, report), report, options);
}
