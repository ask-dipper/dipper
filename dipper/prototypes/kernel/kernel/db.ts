// Postgres, either a server or one kept in a folder. The kernel only needs these two calls.
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

export type Row = Record<string, unknown>;
export interface Sql {
  query(text: string, values?: readonly unknown[]): Promise<Row[]>;
}
export interface Db extends Sql {
  tx<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** A Postgres server, when several processes share the work. */
export function server(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on("error", () => undefined); // A dropped idle connection. The next query says so.
  const over = (client: pg.Pool | pg.PoolClient): Sql => ({
    query: async (text, values = []) => (await client.query<Row>(text, [...values])).rows,
  });
  return {
    ...over(pool),
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(over(client));
        await client.query("COMMIT");
        client.release();
        return result;
      } catch (error) {
        await client.query("ROLLBACK").then(() => client.release(), (lost: Error) => client.release(lost));
        throw error;
      }
    },
    close: async () => pool.end(),
  };
}

/** Postgres in this process, kept in a folder, or in memory without one. One process at a time. */
export function folder(path?: string): Db {
  const lite = path === undefined ? new PGlite() : new PGlite(path);
  return {
    query: async (text, values = []) => (await lite.query<Row>(text, [...values])).rows,
    tx: async (work) =>
      lite.transaction(async (tx) =>
        work({ query: async (text, values = []) => (await tx.query<Row>(text, [...values])).rows }),
      ),
    close: async () => lite.close(),
  };
}
