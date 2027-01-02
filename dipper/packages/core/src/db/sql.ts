// Shared Postgres query primitives. Written against the one call the stores make of a database,
// so only db/postgres.ts knows the driver.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

/** A query on a database. Rows come back unchecked. */
export interface Queries {
  readonly query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly unknown[] }>;
}

/** The calls the stores make of a database. */
export interface Sql extends Queries {
  /**
   * `timeoutMs` is how long to wait for the answer, a free connection included. Unset, it is as long as that takes, as the
   * nightly rollup needs.
   */
  readonly query: (
    text: string,
    values?: readonly unknown[],
    options?: { readonly timeoutMs?: number },
  ) => ReturnType<Queries["query"]>;
  /** Runs the queries in one transaction, committed if `work` resolves and rolled back if not. */
  readonly transaction: <T>(work: (tx: Queries) => Promise<T>) => Promise<T>;
}

/** The value as Postgres keeps it in text: with no zero byte, and no half of a character. */
export const storable = (value: unknown): unknown =>
  typeof value === "string" ? value.replaceAll("\0", "").toWellFormed() : value;

/** The value as JSON that Postgres takes, with nothing in its text that it would refuse. */
export const storedJson = (value: unknown): string =>
  JSON.stringify(value ?? null, (_key, each: unknown) => storable(each));

/** An instant as text, in the form JavaScript writes one. */
export const instant = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** The same instant as `instant` gives it, for a store in memory. */
export const isoInstant = (at: string): string => new Date(at).toISOString();

/** The rows, each checked against the schema and stripped of anything else. */
export function rowsOf<T extends TSchema>(schema: T, rows: readonly unknown[]): Static<T>[] {
  return rows.map((row) => Value.Parse(schema, row));
}

/**
 * Whether Postgres refused the statement for a value in it: one it can't store (class 22), that
 * breaks a constraint (23), or that is too large (54). It wrote nothing, and may take the statement
 * without that value. False when the database is stopping, full or gone, whatever the values.
 */
export function refusedValue(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    /^(?:22|23|54)[0-9A-Z]{3}$/.test(error.code)
  );
}
