import type { DuckDBConnection } from "@duckdb/node-api";
import { needsMainThread } from "../main-thread.ts";

/** Only load the native library for a database user. Release the connection before its
 * database, even if opening the connection or setting up its tables fails. A read worker never
 * loads it: a worker that ends while DuckDB runs a statement takes the whole server down. */
export async function openDuckDB(
  resources: DisposableStack,
  path: string,
  options: Readonly<Record<string, string>>,
): Promise<DuckDBConnection> {
  needsMainThread("DuckDB");
  const { DuckDBInstance } = await import("@duckdb/node-api");
  const instance = await DuckDBInstance.create(path, options);
  resources.defer(() => {
    instance.closeSync();
  });
  const connection = await instance.connect();
  resources.defer(() => {
    connection.closeSync();
  });
  return connection;
}
