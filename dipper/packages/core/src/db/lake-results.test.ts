// stack/cube/lake-results.js, which Cube's DuckDB driver answers repeated queries from. The lake
// here is an attached DuckDB, and `ducklake` holds tables shaped as DuckLake's catalog. The stack
// test in scripts/lake-reader.stack.test.ts runs it on a real one.
import { createRequire } from "node:module";
import { DuckDBInstance } from "@duckdb/node-api";
import { describe, expect, it, vi } from "bun:test";

type Rows = Record<string, unknown>[];
interface Driver {
  getInitiatedState(): Promise<{ instance: { connect(): Promise<unknown> } }>;
  query(sql: string): Promise<Rows>;
  release(): Promise<void>;
}
interface LakeResults {
  readonly lakeDriverOn: (driver: new () => Driver, catalog: string) => new () => Driver;
}

// The file is JavaScript for Cube to load, so TypeScript knows nothing of it.
const loaded: unknown = createRequire(import.meta.url)("../../../../stack/cube/lake-results.js");
const isLakeResults = (value: unknown): value is LakeResults =>
  typeof value === "object" && value !== null && "lakeDriverOn" in value;
if (!isLakeResults(loaded)) {
  throw new Error("Expected lake-results.js to export lakeDriverOn.");
}
const { lakeDriverOn } = loaded;

const CATALOG = `
  ATTACH ':memory:' AS lake;
  CREATE SCHEMA lake.marts;
  CREATE TABLE lake.marts.orders AS SELECT 1 AS id, 10 AS total;
  CREATE TABLE lake.marts.visits AS SELECT 1 AS id;
  CREATE VIEW lake.marts.sales AS SELECT * FROM lake.marts.orders;
  CREATE VIEW lake.marts.recent AS SELECT *, now() AS read_at FROM lake.marts.orders;
  CREATE SCHEMA ducklake;
  CREATE TABLE ducklake.ducklake_snapshot (snapshot_id BIGINT, snapshot_time TIMESTAMPTZ);
  CREATE TABLE ducklake.ducklake_snapshot_changes (snapshot_id BIGINT, changes_made VARCHAR);
  CREATE TABLE ducklake.ducklake_schema AS SELECT 1 AS schema_id, 'marts' AS schema_name, NULL::BIGINT AS end_snapshot;
  CREATE TABLE ducklake.ducklake_table AS SELECT * FROM (VALUES
    (2, 1, 'orders', NULL::BIGINT), (3, 1, 'visits', NULL)) t(table_id, schema_id, table_name, end_snapshot);
  CREATE TABLE ducklake.ducklake_view AS SELECT * FROM (VALUES
    (4, 1, 'sales', 'SELECT * FROM lake.marts.orders', NULL::BIGINT),
    (5, 1, 'recent', 'SELECT *, now() AS read_at FROM lake.marts.orders', NULL)) t(view_id, schema_id, view_name, sql, end_snapshot);
`;

async function lake() {
  const connection = await (await DuckDBInstance.create()).connect();
  await connection.run(CATALOG);
  const state = { broken: false, looks: 0, reads: 0, during: async () => Promise.resolve() };
  // What Dipper uses of Cube's DuckDB driver. Results are looked up on a connection of their own.
  class LakeDriver implements Driver {
    async getInitiatedState() {
      const runAndReadAll = async (sql: string, values: string[]) => {
        state.looks += 1;
        if (state.broken) {
          throw new Error("The catalog is away.");
        }
        return connection.runAndReadAll(sql, values);
      };
      return Promise.resolve({
        instance: { connect: async () => Promise.resolve({ runAndReadAll }) },
      });
    }
    async query(sql: string) {
      state.reads += 1;
      const reader = await connection.runAndReadAll(sql);
      await state.during();
      return reader.getRowObjects();
    }
    async release() {
      return Promise.resolve();
    }
  }
  const driver = new (lakeDriverOn(LakeDriver, "ducklake"))();
  let last = 0;
  /** Commits a snapshot that made these changes, as DuckLake writes them. */
  const commit = async (changes: string, sql = "SELECT 1") => {
    last += 1;
    await connection.run(sql);
    await connection.run(
      `INSERT INTO ducklake.ducklake_snapshot VALUES (${String(last)}, now());
       INSERT INTO ducklake.ducklake_snapshot_changes VALUES (${String(last)}, '${changes}')`,
    );
  };
  await commit(String.raw`created_table:"marts"."orders",inserted_into_table:2`);
  /** Runs a query, and says whether it read the lake or came from what was kept. */
  const run = async (sql: string) => {
    const before = state.reads;
    const rows = await driver.query(sql);
    return { rows, read: state.reads > before };
  };
  return { connection, commit, run, state };
}

const TOTAL = "SELECT sum(total)::INT AS total FROM lake.marts.orders";
const KEPT = { read: false };
const READ = { read: true };

describe("lakeDriverOn", () => {
  it("releases rows after ten minutes without a cache hit or insertion", async () => {
    const { run } = await lake();
    vi.useFakeTimers();
    try {
      await run(TOTAL);
      vi.advanceTimersByTime(9 * 60_000);
      expect(await run(TOTAL)).toMatchObject(KEPT);
      vi.advanceTimersByTime(2 * 60_000);
      expect(await run(TOTAL)).toMatchObject(KEPT);
      vi.advanceTimersByTime(10 * 60_000);
      expect(await run(TOTAL)).toMatchObject(READ);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts fresh after a long backfill instead of replaying every snapshot", async () => {
    const { run, connection } = await lake();
    await run(TOTAL);
    await connection.run(`
      INSERT INTO ducklake.ducklake_snapshot SELECT i, now() FROM range(2, 1002) t(i);
      INSERT INTO ducklake.ducklake_snapshot_changes
        SELECT i, 'inserted_into_table:3' FROM range(2, 1002) t(i);
    `);
    expect(await run(TOTAL)).toMatchObject(READ);
    expect(await run(TOTAL)).toMatchObject(KEPT);
  });

  it("doesn't keep a large text value just because it occupies one cell", async () => {
    const { run } = await lake();
    const sql = "SELECT repeat('x', 5000000) AS text FROM lake.marts.orders";
    await run(TOTAL);
    await run(sql);
    expect((await run(sql)).read).toBe(true);
    expect(await run(TOTAL)).toMatchObject(KEPT);
  });

  it("charges long SQL against the cache even for a single number", async () => {
    const { run } = await lake();
    await run(TOTAL);
    for (let index = 0; index < 100; index += 1) {
      await run(`${TOTAL} /* ${String(index)} ${"x".repeat(180_000)} */`);
    }
    expect(await run(TOTAL)).toMatchObject(READ);
  });

  it("answers a repeated query without reading the lake until its table changes", async () => {
    const { commit, run } = await lake();
    expect(await run(TOTAL)).toEqual({ rows: [{ total: 10 }], read: true });
    expect(await run(TOTAL)).toEqual({ rows: [{ total: 10 }], read: false });
    await commit("inserted_into_table:3", "INSERT INTO lake.marts.visits VALUES (2)");
    expect(await run(TOTAL)).toMatchObject(KEPT);
    await commit("inlined_insert:2", "INSERT INTO lake.marts.orders VALUES (2, 5)");
    expect(await run(TOTAL)).toEqual({ rows: [{ total: 15 }], read: true });
    expect(await run(TOTAL)).toMatchObject(KEPT);
  });

  it("follows a view to the tables it reads, and notices when the view changes", async () => {
    const { commit, run } = await lake();
    const sql = "WITH s AS (SELECT * FROM lake.marts.sales) SELECT count(*)::INT AS n FROM s";
    await run(sql);
    expect(await run(sql)).toMatchObject(KEPT);
    await commit("deleted_from_table:2", "DELETE FROM lake.marts.orders");
    expect(await run(sql)).toEqual({ rows: [{ n: 0 }], read: true });
    await commit(String.raw`dropped_view:4,created_view:"marts"."sales"`);
    expect(await run(sql)).toMatchObject(READ);
  });

  it("reads again when a build swaps the table for one of the same name", async () => {
    const { commit, run } = await lake();
    await run(TOTAL);
    await commit(
      String.raw`dropped_table:2,altered_table:9`,
      `CREATE OR REPLACE TABLE lake.marts.orders AS SELECT 1 AS id, 99 AS total;
       UPDATE ducklake.ducklake_table SET table_id = 9 WHERE table_name = 'orders'`,
    );
    expect(await run(TOTAL)).toEqual({ rows: [{ total: 99 }], read: true });
    await commit("inserted_into_table:9", "INSERT INTO lake.marts.orders VALUES (2, 1)");
    expect(await run(TOTAL)).toEqual({ rows: [{ total: 100 }], read: true });
  });

  it("doesn't keep rows read while their table was changing", async () => {
    const { commit, run, state } = await lake();
    state.during = async () => {
      state.during = async () => Promise.resolve();
      await commit("inserted_into_table:2", "INSERT INTO lake.marts.orders VALUES (2, 5)");
    };
    await run(TOTAL);
    expect(await run(TOTAL)).toEqual({ rows: [{ total: 15 }], read: true });
  });

  it.each([
    "SELECT current_date AS d FROM lake.marts.orders",
    "SELECT now() AS d FROM lake.marts.orders",
    "SELECT random() AS r FROM lake.marts.orders",
    "SELECT read_at FROM lake.marts.recent",
    "SELECT * FROM lake.marts.orders USING SAMPLE 1 ROWS",
    "SELECT count(*) AS n FROM ducklake.ducklake_table",
    "SELECT count(*) AS n FROM duckdb_tables()",
  ])("always runs %s", async (sql) => {
    const { run } = await lake();
    await run(sql);
    expect(await run(sql)).toMatchObject(READ);
  });

  it.each([
    "SELECT date_trunc('day', timezone('UTC', TIMESTAMP '2026-01-01')) AS d, count(DISTINCT id) AS n FROM lake.marts.orders GROUP BY 1",
    "SELECT row_number() OVER (ORDER BY id) AS n, split_part('a-b', '-', 1) AS p FROM lake.marts.orders",
    "SELECT o.id FROM LAKE.Marts.Orders o CROSS JOIN generate_series(1, 2) CROSS JOIN (VALUES (1)) v(x)",
  ])("keeps %s", async (sql) => {
    const { run } = await lake();
    await run(sql);
    expect(await run(sql)).toMatchObject(KEPT);
  });

  it("starts over when it can't follow the catalog's changes", async () => {
    const { connection, commit, run } = await lake();
    const again = async () => {
      expect(await run(TOTAL)).toMatchObject(READ);
      expect(await run(TOTAL)).toMatchObject(KEPT);
    };
    await again();
    // A kind of change this version doesn't know.
    await commit("dropped_schema:1");
    await again();
    // The last snapshot seen has expired.
    await commit("inserted_into_table:3");
    await connection.run("DELETE FROM ducklake.ducklake_snapshot WHERE snapshot_id < 3");
    await again();
    // A restored backup has another snapshot of the same number.
    await connection.run(
      "UPDATE ducklake.ducklake_snapshot SET snapshot_time = snapshot_time - INTERVAL 1 DAY",
    );
    await again();
  });

  it("reads the lake as before while the catalog can't be asked", async () => {
    const { run, state } = await lake();
    await run(TOTAL);
    state.broken = true;
    expect(await run(TOTAL)).toMatchObject(READ);
    state.broken = false;
    expect(await run(TOTAL)).toMatchObject(READ);
    expect(await run(TOTAL)).toMatchObject(KEPT);
  });

  it("asks the catalog once for a repeated query", async () => {
    const { run, state } = await lake();
    await run(TOTAL);
    const before = state.looks;
    await run(TOTAL);
    expect(state.looks - before).toBe(1);
  });
});
