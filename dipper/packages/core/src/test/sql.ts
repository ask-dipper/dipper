// Runs SQL over rows as one made-up person, for tests that don't care who asks.
import type { QueryResult } from "../cube/schema.ts";
import * as sql from "../derived/run-sql.ts";

const NOBODY: sql.SqlCaller = { owner: "nobody@acme.com", signal: undefined };

export async function runSqlOver(run: sql.SqlRun): Promise<QueryResult> {
  return sql.runSqlOver(run, NOBODY);
}

export async function runSql(
  input: Parameters<typeof sql.runSql>[0],
  select: string,
): Promise<QueryResult> {
  return sql.runSql(input, select, NOBODY);
}
