// What the Data page's Raw tables layer shows, worked out from load.list and a look at a load's
// raw tables: the loads that can be looked at, and a table's columns and rows as text.
import { isBookkeeping, type LoadList, type RawTable } from "@dipper/core/browser";

/** A load whose raw tables can be looked at: Dagster says which dataset its rows land in. */
export interface RawLoad {
  readonly name: string;
  readonly title: string;
}

export function rawLoads(list: LoadList): RawLoad[] {
  return list.loads
    .filter(({ dataset }) => dataset !== undefined)
    .map(({ name, title }) => ({ name, title }));
}

/** A load's raw tables, such as /data/raw/shopify_orders_load, or one of them. */
export function rawPath(load: string, table?: string): string {
  const base = `/data/raw/${encodeURIComponent(load)}`;
  return table === undefined ? base : `${base}/${encodeURIComponent(table)}`;
}

/** The source's own tables first, so a load opens on one, then the loader's bookkeeping. */
export const ownFirst = (tables: readonly RawTable[]): RawTable[] => [
  ...tables.filter(({ name }) => !isBookkeeping(name)),
  ...tables.filter(({ name }) => isBookkeeping(name)),
];

/** The table by this name, whatever case the warehouse gives its name. */
export function tableIn(tables: readonly RawTable[], name: string): RawTable | undefined {
  return tables.find((table) => table.name.toLowerCase() === name.toLowerCase());
}
