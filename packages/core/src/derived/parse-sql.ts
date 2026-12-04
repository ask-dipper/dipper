// DuckDB's own reading of a statement's shape, without running it. A new metric's SQL is checked
// with it (metrics/expression.ts), and so is a developer's query of the warehouse
// (warehouse/select.ts). The database is in memory, holds nothing, and only parses.
import { DuckDBInstance } from "@duckdb/node-api";

/** The one value DuckDB returns for a statement that reads nothing. */
async function scalar(sql: string, value: string): Promise<unknown> {
  const instance = await DuckDBInstance.create(":memory:", { enable_external_access: "false" });
  const connection = await instance.connect();
  try {
    const reader = await connection.runAndReadAll(sql, [value]);
    return reader.getRows()[0]?.[0];
  } finally {
    connection.closeSync();
  }
}

/**
 * The statement as DuckDB's parser reads it: what its json_serialize_sql returns, parsed. A
 * statement DuckDB can't read comes back as its error, not a throw.
 */
export async function parseSql(sql: string): Promise<unknown> {
  const reply = await scalar("SELECT json_serialize_sql($1::VARCHAR)", sql);
  const parsed: unknown = typeof reply === "string" ? JSON.parse(reply) : undefined;
  return parsed;
}

/**
 * A statement parseSql reads, written back by DuckDB from the same tree: no comment, no trailing
 * semicolon. Throws for a statement parseSql can't read.
 */
export async function renderSql(sql: string): Promise<string> {
  const reply = await scalar("SELECT json_deserialize_sql(json_serialize_sql($1::VARCHAR))", sql);
  return typeof reply === "string" ? reply : "";
}
