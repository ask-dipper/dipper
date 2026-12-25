// A cube's key over one or more of its mart's columns (concept/metrics.md#the-cube): whether dbt
// tests it, the SQL a key dimension reads, and the SQL Cube counts its distinct values by.
import type { Warehouse } from "../warehouse-settings.ts";
import type { Mart } from "../marts/dbt.ts";

/**
 * Whether dbt tests the columns together as a key: one column tested unique and never empty, or
 * several that are each never empty and that a model-level unique_combination test names.
 */
export function testsKey(mart: Mart, columns: readonly string[]): boolean {
  const found = columns.map((name) => mart.columns.find((column) => column.name === name));
  if (found.some((column) => column?.notNull !== true)) {
    return false;
  }
  const [only, ...more] = found;
  if (more.length === 0) {
    return only?.unique === true;
  }
  const asked = new Set(columns);
  return (mart.uniqueTogether ?? []).some(
    (together) => together.length === asked.size && together.every((name) => asked.has(name)),
  );
}

/** A composite key exists only where every column has a value. */
export const completeKey = (columns: readonly string[]): string =>
  columns.map((column) => `${column} IS NOT NULL`).join(" AND ");

// Count native values so distinctness uses the same types as the join. Snowflake skips rows
// with any NULL in a multi-column COUNT DISTINCT. DuckDB counts a tuple even with NULL inside.
export function keySql(columns: readonly string[], warehouse: Warehouse | undefined): string {
  const list = columns.join(", ");
  if (columns.length === 1 || warehouse === "snowflake") {
    return list;
  }
  return `CASE WHEN ${completeKey(columns)} THEN (${list}) END`;
}

/**
 * One value for the columns together, as a key dimension reads them. Each column but the last is
 * written after its length, so no two rows' values read alike, whatever they hold: a|, b and a, |b
 * differ. A row where one of them is empty has no key, as in DuckDB and Snowflake alike.
 */
export function joinedKeySql(columns: readonly string[]): string {
  const text = (column: string): string => `CAST(${column} AS VARCHAR)`;
  const last = columns.at(-1) ?? "";
  if (columns.length <= 1) {
    return last;
  }
  const lengthed = columns
    .slice(0, -1)
    .map((column) => `CAST(LENGTH(${text(column)}) AS VARCHAR) || ':' || ${text(column)}`);
  return [...lengthed, text(last)].join(" || '|' || ");
}
