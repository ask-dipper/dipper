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
  /** Runs the queries in one transaction, committed if `work` resolves and rolled back if not. */
  readonly transaction: <T>(work: (tx: Queries) => Promise<T>) => Promise<T>;
}

/** An instant as text, in the form JavaScript writes one. */
export const instant = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** The rows, each checked against the schema and stripped of anything else. */
export function rowsOf<T extends TSchema>(schema: T, rows: readonly unknown[]): Static<T>[] {
  return rows.map((row) => Value.Parse(schema, row));
}

/**
 * Whether Postgres answered the statement with an error, so it changed nothing. False for a
 * connection that failed, which leaves that unknown. Only Postgres's own errors have a severity.
 */
export function refused(error: unknown): boolean {
  return error instanceof Error && "severity" in error;
}
