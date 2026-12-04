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
  for (const [index, each] of flat.entries()) {
    // DuckDB ignores case in a column's name.
    const name = each.flat.toLowerCase();
    const other = flat.slice(index + 1).find((later) => later.flat.toLowerCase() === name);
    if (other !== undefined) {
      throw new CommandError(
        "invalid_input",
        `${each.column.name} and ${other.column.name} would both be ${each.flat} in SQL. Leave one out.`,
      );
    }
  }
  return flat;
}

/**
 * The member a column the SQL returned under `name` goes back to, with its title and format.
 * Tables may share a member, such as the same metric by week and by month, and the first table's
 * column is used. When tables hold different members under that name, nothing says which one the
 * SQL meant, so there is none.
 */
export function keptColumn(name: string, tables: readonly (readonly Flat[])[]): Column | undefined {
  const matches = tables.flatMap((columns) => columns.filter((each) => each.flat === name));
  const [first] = matches;
  if (first === undefined || matches.some((each) => each.column.name !== first.column.name)) {
    return undefined;
  }
  return first.column;
}
