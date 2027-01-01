import type { DuckDBConnection } from "@duckdb/node-api";

/** Only load the native library for a database user. Release the connection before its
 * database, even if opening the connection or setting up its tables fails. */
export async function openDuckDB(
  resources: DisposableStack,
  path: string,
  options: Readonly<Record<string, string>>,
): Promise<DuckDBConnection> {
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
