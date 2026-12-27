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
    transaction: async (work) => inTransaction(await checkOut(pool), work, report),
    close: async () => pool.end(),
  };
}

// The query under way rejects with the same error, and a query after it is refused.
const heardByQuery = (): void => undefined;

/**
 * A connection of the caller's own, to give back with giveBack. The pool stops listening for its
 * errors meanwhile, and with no listener a dropped connection would stop the process.
 */
async function checkOut(pool: Pool): Promise<PoolClient> {
  const client = await pool.connect();
  client.on("error", heardByQuery);
  return client;
}

/** Gives the connection back, or closes it when something broke. */
function giveBack(client: PoolClient, broken?: Error): void {
  client.release(broken);
  // The pool listens again by now. A closed one can still report how it ended.
  if (broken === undefined) {
    client.off("error", heardByQuery);
  }
}

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

const noneFree = (): Error => new Error("No connection was free in time");

/** A free connection. One that comes too late goes straight back. */
async function freeWithin(pool: Pool, timeoutMs: number): Promise<PoolClient> {
  const connecting = checkOut(pool);
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    late.reject(noneFree());
    connecting.then(
      (client) => {
        giveBack(client);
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
  const left = Math.ceil(end - performance.now());
  if (left <= 0) {
    giveBack(client);
    throw noneFree();
  }
  const limited = { ...query, query_timeout: left };
  let broken: Error | undefined;
  try {
    return await client.query(limited);
  } catch (error) {
    // This closes the connection, whether or not Postgres ever answers.
    broken = asError(error);
    throw error;
  } finally {
    giveBack(client, broken);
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
      broken = asError(rollback);
    }
    throw error;
  } finally {
    giveBack(client, broken);
  }
}
