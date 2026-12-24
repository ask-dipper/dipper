// Sample rows from warehouse tables and pipe checks. Raw tables and mart rows use
// the same sample size and text limits.
import Type, { type Static, type TInteger, type TOptional } from "typebox";

/** How many rows a table sample reads by default. */
export const FEW_ROWS = 5;

/** The most rows in a table sample. */
export const MOST_ROWS = 50;

/** Default length of a sampled value. Longer text ends in an ellipsis. */
export const MOST_TEXT = 200;

/** The most characters of one value a table sample can ask for. */
export const LONGEST_TEXT = 4000;

/** A command's `characters`: the most of each value it gives, up to LONGEST_TEXT. */
export const charactersAsked = (more = ""): TOptional<TInteger> =>
  Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: LONGEST_TEXT,
      description: `The most characters of each value, 1 to ${LONGEST_TEXT.toLocaleString("en-US")}. Longer text is cut, with an ellipsis. Left out, ${String(MOST_TEXT)}.${more}`,
    }),
  );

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
