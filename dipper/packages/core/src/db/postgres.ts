// Opens a Postgres pool and gives database adapters queries and transactions.
import { Pool, type PoolClient, type QueryResult } from "pg";
import type { Queries, Sql } from "./sql.ts";

/** How long a process waits for Postgres before it gives up on a connection. */
const CONNECT_MS = 5000;

type Report = (error: unknown) => void;

/** The most connections a pool opens, unless its process shares the database between threads. */
const CONNECTIONS = 4;

/**
 * A small pool on the database. pg reports a dropped idle connection, such as when Postgres
 * restarts, as an error on the pool, and with no listener Node would stop the process.
 */
export function postgres(
  databaseUrl: string,
  report: Report,
  connections = CONNECTIONS,
): Sql & { readonly close: () => Promise<void> } {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: connections,
    connectionTimeoutMillis: CONNECT_MS,
  });
  pool.on("error", report);
  return {
    query: async (text, values = [], { timeoutMs } = {}) =>
      timeoutMs === undefined
        ? pool.query({ text, values: [...values] })
        : timed(pool, { text, values: [...values] }, timeoutMs),
    transaction: async (work) => inTransaction(await pool.connect(), work, report),
    close: async () => pool.end(),
  };
}

/** A free connection. One that comes too late goes straight back. */
async function freeWithin(pool: Pool, timeoutMs: number): Promise<PoolClient> {
  const connecting = pool.connect();
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    late.reject(new Error("No connection was free in time"));
    connecting.then(
      (client) => {
        client.release();
      },
      () => undefined,
    );
  }, timeoutMs);
  try {
    return await Promise.race([connecting, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** Asks in the time left once a connection is free, so a caller that gave up sends nothing. */
async function timed(
  pool: Pool,
  query: { readonly text: string; readonly values: unknown[] },
  timeoutMs: number,
): Promise<QueryResult> {
  const end = performance.now() + timeoutMs;
  const client = await freeWithin(pool, timeoutMs);
  const limited = { ...query, query_timeout: Math.max(1, Math.ceil(end - performance.now())) };
  try {
    const result = await client.query(limited);
    client.release();
    return result;
  } catch (error) {
    // This closes the connection, whether or not Postgres ever answers.
    client.release(true);
    throw error;
  }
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
