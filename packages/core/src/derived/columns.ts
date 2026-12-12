// How a result's columns look to SQL (concept/datasets.md#derived-datasets): member names with
// dots as underscores, and which member a column the SQL returns goes back to.
import { CommandError } from "../errors.ts";
import type { Column } from "../cube/schema.ts";

export interface Flat {
  /** The column's name in SQL, such as sales_net_revenue. */
  readonly flat: string;
  readonly column: Column;
}

/** One table's columns as SQL sees them. Two members that would share a name are an error. */
export function flattened(columns: readonly Column[]): Flat[] {
  const flat = columns.map((column) => ({ flat: column.name.replaceAll(".", "_"), column }));
  // DuckDB ignores case. Report the first pair in the order the query named them.
  const names = Map.groupBy(flat, (each) => each.flat.toLowerCase());
  for (const [each, other] of names.values()) {
    if (each !== undefined && other !== undefined) {
      throw new CommandError(
        "invalid_input",
        `${each.column.name} and ${other.column.name} would both be ${each.flat} in SQL. Leave one out.`,
      );
    }
  }
  return flat;
}

/**
 * Index the original members once for the columns the SQL returns, with their titles and formats.
 * Tables may share a member, such as the same metric by week and by month, and the first table's
 * column is used. When tables hold different members under that name, nothing says which one the
 * SQL meant, so there is none.
 */
export function keptColumns(
  tables: readonly (readonly Flat[])[],
): ReadonlyMap<string, Column | undefined> {
  const kept = new Map<string, Column | undefined>();
  for (const table of tables) {
    for (const { flat, column } of table) {
      if (!kept.has(flat)) {
        kept.set(flat, column);
      } else if (kept.get(flat)?.name !== column.name) {
        kept.set(flat, undefined);
      }
    }
  }
  return kept;
}
