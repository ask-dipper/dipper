// Turns what DuckDB returned into a result's columns and cells.
import { DuckDBTypeId, type DuckDBType, type Json } from "@duckdb/node-api";
import { CommandError } from "../errors.ts";
import type { Column } from "../cube/schema.ts";
import { keptColumn, type Flat } from "./columns.ts";

const NUMBERS = new Set([
  DuckDBTypeId.TINYINT,
  DuckDBTypeId.SMALLINT,
  DuckDBTypeId.INTEGER,
  DuckDBTypeId.BIGINT,
  DuckDBTypeId.UTINYINT,
  DuckDBTypeId.USMALLINT,
  DuckDBTypeId.UINTEGER,
  DuckDBTypeId.UBIGINT,
  DuckDBTypeId.HUGEINT,
  DuckDBTypeId.UHUGEINT,
  DuckDBTypeId.FLOAT,
  DuckDBTypeId.DOUBLE,
  DuckDBTypeId.DECIMAL,
]);
const TIMES = new Set([
  DuckDBTypeId.DATE,
  DuckDBTypeId.TIMESTAMP,
  DuckDBTypeId.TIMESTAMP_S,
  DuckDBTypeId.TIMESTAMP_MS,
  DuckDBTypeId.TIMESTAMP_NS,
]);

/** A column the SQL left under a member's flattened name goes back to that member. */
export function outputColumn(
  name: string,
  type: DuckDBType | undefined,
  tables: readonly (readonly Flat[])[],
): Column {
  const kind = kindOf(name, type);
  const kept = keptColumn(name, tables);
  return kept === undefined ? { name, title: name, type: kind } : { ...kept, type: kind };
}

function kindOf(name: string, type: DuckDBType | undefined): Column["type"] {
  const id = type?.typeId;
  if (id !== undefined && NUMBERS.has(id)) {
    return "number";
  }
  if (id !== undefined && TIMES.has(id)) {
    return "time";
  }
  if (id === DuckDBTypeId.BOOLEAN) {
    return "boolean";
  }
  if (id === DuckDBTypeId.VARCHAR) {
    return "string";
  }
  throw new CommandError(
    "invalid_input",
    `Column ${name} is ${String(type)}. Results hold numbers, text, dates, and true or false; cast it to one of those.`,
  );
}

/** DuckDB's JSON form, as a result holds it: numbers as numbers, times as Cube writes them. */
export function cell(value: Json | undefined, column: Column): string | number | boolean | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (column.type === "number") {
    // Dividing a double by zero gives Infinity or NaN, which JSON can't hold.
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  if (column.type === "time" && typeof value === "string") {
    return cubeTime(value);
  }
  return typeof value === "boolean" || typeof value === "string" ? value : JSON.stringify(value);
}

/** Such as 2026-11-02T00:00:00.000, from DuckDB's 2026-11-02 or 2026-11-02 00:00:00. */
function cubeTime(value: string): string {
  const [date = "", time = "00:00:00"] = value.split(" ");
  const [whole = "00:00:00", fraction = ""] = time.split(".");
  return `${date}T${whole}.${fraction.padEnd(3, "0").slice(0, 3)}`;
}
