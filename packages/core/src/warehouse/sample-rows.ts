// A few raw rows of a table, as a pipe's check reports them (pipes/checks.ts) and a
// look at raw tables (sources/raw-read.ts), and how they reach someone without the pii scope.
import Type, { type Static } from "typebox";

/** Rows by column name. */
export const SampleRows = Type.Array(Type.Record(Type.String(), Type.Unknown()));

/** The same tables with every sample value masked, column names kept. */
export function maskSamples<T extends { readonly sample: Static<typeof SampleRows> }>(
  tables: readonly T[],
): T[] {
  const masked = (row: Readonly<Record<string, unknown>>) =>
    Object.fromEntries(Object.keys(row).map((column) => [column, "(masked)"]));
  return tables.map((table) => ({ ...table, sample: table.sample.map(masked) }));
}
