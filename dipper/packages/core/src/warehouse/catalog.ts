// Discover tables through the same checked, read-only connection as warehouse.query.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { readsWarehouse } from "../access/access.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { queryWarehouse, type Queried, MOST_ROWS } from "./query.ts";
import { quotedName, textLiteral } from "./sql-text.ts";

export const Identifier = Type.String({ pattern: "^[a-zA-Z_][a-zA-Z0-9_]*$" });
export const TableName = Type.String({
  pattern: "^[a-zA-Z_][a-zA-Z0-9_]*([.][a-zA-Z_][a-zA-Z0-9_]*){2}$",
  description: "Database.schema.table or view, using unquoted names.",
});
export const CatalogColumn = Type.Object({
  name: Type.String(),
  type: Type.String(),
  nullable: Type.Boolean(),
  description: Type.Optional(Type.String()),
});
export type CatalogColumn = Static<typeof CatalogColumn>;
const ColumnRow = Type.Object({
  column_name: Type.String(),
  data_type: Type.String(),
  is_nullable: Type.String(),
  comment: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

export function requireReader(context: Context): void {
  if (!readsWarehouse(context.person)) {
    throw new CommandError(
      "forbidden",
      "Only developers and people with the warehouse scope can inspect warehouse tables.",
    );
  }
  if (context.cubeDrafts === undefined) {
    throw new CommandError("not_set_up", "Mount the Cube drafts folder to read the warehouse.");
  }
}
export function snowflake(context: Context): boolean {
  return (context.warehouse?.kind ?? context.cube.warehouse) === "snowflake";
}
function catalog(context: Context, database?: string): string {
  return snowflake(context) && database !== undefined
    ? `${quotedName(database.toUpperCase())}.information_schema`
    : "information_schema";
}
function equals(context: Context, field: string, value: string): string {
  return snowflake(context)
    ? `${field} = ${textLiteral(value.toUpperCase())}`
    : `lower(${field}) = ${textLiteral(value.toLowerCase())}`;
}
export async function listTables(
  context: Context,
  database?: string,
  schema?: string,
  offset = 0,
): Promise<Queried> {
  const filters = [];
  if (database !== undefined) {
    filters.push(equals(context, "table_catalog", database));
  }
  if (schema !== undefined) {
    filters.push(equals(context, "table_schema", schema));
  }
  const where = filters.length === 0 ? "" : `WHERE ${filters.join(" AND ")}`;
  return queryWarehouse(
    context,
    `SELECT table_catalog, table_schema, table_name, table_type FROM ${catalog(context, database)}.tables ${where} ORDER BY 1,2,3 LIMIT ${String(MOST_ROWS + 1)} OFFSET ${String(offset)}`,
  );
}
function columnOf(row: Record<string, unknown>): CatalogColumn {
  const raw = Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]),
  );
  if (!Value.Check(ColumnRow, raw)) {
    throw new CommandError("upstream", "The warehouse returned incomplete column metadata.");
  }
  return {
    name: raw.column_name.toLowerCase(),
    type: raw.data_type,
    nullable: raw.is_nullable === "YES",
    ...(raw.comment !== undefined && raw.comment !== null ? { description: raw.comment } : {}),
  };
}
export async function describeTable(context: Context, table: string): Promise<CatalogColumn[]> {
  requireReader(context);
  if (!Value.Check(TableName, table)) {
    throw invalidInput("Name the full database.schema.table.");
  }
  const [database = "", schema = "", name = ""] = table.split(".");
  const where = [
    equals(context, "table_catalog", database),
    equals(context, "table_schema", schema),
    equals(context, "table_name", name),
  ].join(" AND ");
  const sql = `SELECT column_name, data_type, ordinal_position, is_nullable${snowflake(context) ? ", comment" : ""} FROM ${catalog(context, database)}.columns WHERE ${where} ORDER BY ordinal_position`;
  const columns: CatalogColumn[] = [];
  for (;;) {
    const page = await queryWarehouse(
      context,
      `${sql} LIMIT ${String(MOST_ROWS + 1)} OFFSET ${String(columns.length)}`,
    );
    columns.push(...page.rows.map(columnOf));
    if (!page.truncated) {
      break;
    }
  }
  if (columns.length === 0) {
    throw new CommandError(
      "not_found",
      `No visible columns for ${table}. Check the name and the reader's access.`,
    );
  }
  return columns;
}
