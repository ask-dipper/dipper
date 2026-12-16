// warehouse.get over made-up client repos: what everyone learns, and what only authors do. And
// warehouse.query on a fake Cube: what a developer's SELECT returns, and who may run one.
import { readFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeAll, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { queryWarehouse } from "../warehouse/query.ts";
import { clientRepo, fixtureRepo, supportContext } from "./client-repo.ts";

const cube = fakeCube();

const CUBES = `cubes:
  - name: orders
    sql_table: DIPPER_SAMPLE_SHOP.DEVELOPMENT_MARTS.fct_orders
  - name: refunds
    sql_table: DIPPER_SAMPLE_SHOP.DEVELOPMENT_MARTS.fct_refunds
  - name: coverage
    sql_table: DIPPER_SAMPLE_SHOP.PIPELINES.COVERAGE
  - name: blended
    sql: select * from DIPPER_SAMPLE_SHOP.SECRET_SCHEMA.t
`;

/** A client repo whose Cube model reads Snowflake tables. */
async function snowflakeRepo(): Promise<string> {
  const repoDir = await clientRepo(false);
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  await writeFile(join(repoDir, "model", "cubes", "all.yml"), CUBES);
  return repoDir;
}

const SNOWFLAKE = { kind: "snowflake", database: "DIPPER_SAMPLE_SHOP" };

describe("warehouse.get on Snowflake", () => {
  let repoDir: string;
  const as = (email: string) => ({ ...cube.as(email, repoDir), warehouse: SNOWFLAKE });

  beforeAll(async () => {
    repoDir = await snowflakeRepo();
  });

  it("tells a developer the warehouse, its database, and the schemas the cubes read", async () => {
    expect(await runCommand("warehouse.get", {}, as("omar@acme.com"))).toEqual({
      ok: true,
      result: {
        kind: "snowflake",
        name: "Snowflake",
        sql: "snowflake",
        database: "DIPPER_SAMPLE_SHOP",
        reads: [
          {
            database: "DIPPER_SAMPLE_SHOP",
            schema: "DEVELOPMENT_MARTS",
            cubes: ["orders", "refunds"],
          },
          { database: "DIPPER_SAMPLE_SHOP", schema: "PIPELINES", cubes: ["coverage"] },
        ],
      },
    });
  });

  it("tells a developer and the support account the same", async () => {
    const admin = await runCommand("warehouse.get", {}, as("omar@acme.com"));
    const support = await runCommand(
      "warehouse.get",
      {},
      {
        ...supportContext(repoDir, cube.cube),
        warehouse: SNOWFLAKE,
      },
    );
    expect(admin).toMatchObject({ result: { database: "DIPPER_SAMPLE_SHOP" } });
    expect(support).toEqual(admin);
  });

  it("tells everyone else only which warehouse it is", async () => {
    for (const email of ["sam@acme.com", "li@acme.com"]) {
      expect(await runCommand("warehouse.get", {}, as(email))).toEqual({
        ok: true,
        result: { kind: "snowflake", name: "Snowflake", sql: "snowflake" },
      });
    }
  });

  it("is left out of the external MCP", async () => {
    const context = { ...as("omar@acme.com"), surface: { name: "mcp" } as const };
    expect(await runCommand("warehouse.get", {}, context)).toMatchObject({ ok: false });
  });
});

describe("warehouse.get on a lake", () => {
  it("names Acme's lake and where its cubes read, with DuckDB's SQL", async () => {
    const repoDir = await fixtureRepo();
    const context = { ...cube.as("omar@acme.com", repoDir), warehouse: { kind: "ducklake" } };
    expect(await runCommand("warehouse.get", {}, context)).toMatchObject({
      ok: true,
      result: {
        kind: "ducklake",
        name: "DuckLake",
        sql: "duckdb",
        reads: [
          { database: "lake", schema: "main", cubes: ["coverage"] },
          { database: "lake", schema: "marts" },
        ],
      },
    });
  });

  it("is DuckDB where nothing names the warehouse, and lists no schemas with no model", async () => {
    const repoDir = await clientRepo(false);
    expect(await runCommand("warehouse.get", {}, cube.as("omar@acme.com", repoDir))).toEqual({
      ok: true,
      result: { kind: "duckdb", name: "DuckDB", sql: "duckdb", reads: [] },
    });
  });
});

describe("warehouse.query", () => {
  const N = "dipper_warehouse_query.dipper_n";
  const ROW = "dipper_warehouse_query.dipper_row";
  let repoDir: string;
  let drafts: string;

  beforeAll(async () => {
    repoDir = await fixtureRepo();
    drafts = await mkdtemp(join(tmpdir(), "dipper-drafts-"));
  });

  const as = (email: string, kind = "ducklake"): Context => {
    cube.members.set("everyone", [
      { name: N, kind: "dimension", type: "number" },
      { name: ROW, kind: "dimension", type: "string" },
    ]);
    return { ...cube.as(email, repoDir), cubeDrafts: drafts, warehouse: { kind } };
  };

  /** Cube's answer with these rows, each as the draft packs it. */
  const reply = (rows: readonly string[]) => ({
    annotation: {
      measures: {},
      dimensions: { [N]: { type: "number", title: "n" }, [ROW]: { type: "string", title: "row" } },
      timeDimensions: {},
    },
    data: rows.map((row, index) => ({ [N]: index + 1, [ROW]: row })),
  });

  const SQL =
    "select sku, count(*) as n from development_check_dim_products_marts.dim_products group by sku having count(*) > 1";

  const duplicates = `with orders as (
    select "Order ID" from "DEV_DB"."Staging"."Orders"
  )
  select "Order ID", count(*) over (partition by "Order ID") as "Copies"
  from orders
  qualify "Copies" > 1 and row_number() over (partition by "Order ID" order by "Order ID") = 1
  order by "Order ID" desc nulls last; -- preserve the requested order`;

  it("runs a checked Snowflake CTE with QUALIFY in a private draft using the Cube reader", async () => {
    let sql = "";
    cube.replies.push(() => {
      const [draft] = readdirSync(drafts);
      const file = join(drafts, draft ?? "", "cubes", "dipper_warehouse_query.yml");
      const model: unknown = parse(readFileSync(file, "utf8"));
      const checked = Value.Parse(
        Type.Object({ cubes: Type.Array(Type.Object({ sql: Type.String() })) }),
        model,
      );
      sql = checked.cubes[0]?.sql ?? "";
      return reply(['{"Order ID":9007199254740993,"Copies":3}', '{"Order ID":42,"Copies":2}']);
    });
    expect(
      await runCommand("warehouse.query", { sql: duplicates }, as("omar@acme.com", "snowflake")),
    ).toEqual({
      ok: true,
      result: {
        rows: [
          { "Order ID": "9007199254740993", Copies: 3 },
          { "Order ID": 42, Copies: 2 },
        ],
        truncated: false,
      },
    });
    expect(cube.queries).toEqual([
      expect.objectContaining({ dimensions: [N, ROW], order: [[N, "asc"]], limit: 201 }),
    ]);
    expect(sql).toContain('"DEV_DB"."Staging"."Orders"');
    expect(sql).toContain("QUALIFY");
    expect(sql).toMatch(
      /ROW_NUMBER\(\) OVER \(ORDER BY (?:dipper_result\.)?"Order ID" DESC NULLS LAST\) AS dipper_n/iu,
    );
    expect(sql).toMatch(/TO_JSON\(OBJECT_CONSTRUCT_KEEP_NULL\(dipper_result\.\*\)\)/iu);
    expect(sql).toMatch(/ORDER BY dipper_n LIMIT 201$/iu);
    expect(sql).not.toContain("--");
    expect(await readdir(drafts)).toEqual([]);
  });

  it.each([200, 201])(
    "keeps Snowflake nulls, column spelling and the text limit at %i rows",
    async (count) => {
      const long = "a".repeat(205);
      cube.replies.push(
        reply(
          Array.from({ length: count }, (_, i) =>
            JSON.stringify({ ID: i, "a note": i === 0 ? null : long }),
          ),
        ),
      );
      const sql = 'SELECT ID, "a note" FROM DEV.STAGING.ORDERS ORDER BY ID';
      const answer = await runCommand("warehouse.query", { sql }, as("omar@acme.com", "snowflake"));
      expect(answer).toMatchObject({ ok: true, result: { truncated: count > 200 } });
      expect(answer).toHaveProperty("result.rows.length", 200);
      expect(answer).toHaveProperty("result.rows.0", { ID: 0, "a note": null });
      expect(answer).toHaveProperty("result.rows.199", {
        ID: 199,
        "a note": `${"a".repeat(200)}…`,
      });
    },
  );

  it("keeps Snowflake SQL away from Cube for viewers, editors and non-developer admins", async () => {
    for (const email of ["sam@acme.com", "li@acme.com", "maya@acme.com"]) {
      expect(
        await runCommand("warehouse.query", { sql: duplicates }, as(email, "snowflake")),
      ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
    expect(cube.metaReads).toEqual([]);
    expect(cube.queries).toEqual([]);
  });

  it.each([
    "UPDATE dev.stg.orders SET i = 2",
    "SELECT 1; DELETE FROM dev.stg.orders",
    "WITH q AS (SELECT 1) DELETE FROM dev.stg.orders",
    "WITH q AS (SELECT * FROM @my_stage/raw) SELECT * FROM q",
    "SELECT * FROM dev.stg.orders WHERE id IN (SELECT id FROM TABLE(RESULT_SCAN('x')))",
    "SELECT * FROM dev.stg.orders JOIN TABLE(FLATTEN(INPUT => payload)) t ON TRUE",
    "SELECT * FROM @~/input",
    "SELECT * FROM @%orders",
    "SELECT * FROM 'file.csv'",
    "SELECT * FROM db.stg.my_function(1)",
    "SELECT * FROM identifier('DEV.STG.ORDERS')",
    "SELECT * FROM information_schema.sessions",
    "SELECT * FROM SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY",
    'SELECT * FROM "snowflake"."account_usage"."users"',
    "SELECT SYSTEM$GET_PRIVATELINK_CONFIG()",
    "SELECT current_account(), current_role()",
    "SELECT current_warehouse",
    "SELECT cookie.nextval",
    "SELECT $session_name",
    "SELECT 1 INTO :x",
    "SELECT * FROM dev.stg.orders FOR UPDATE",
    "SELECT '{CUBE}'",
    "SHOW PARAMETERS",
    "CALL db.stg.proc()",
    "SELECT FROM",
  ])("rejects Snowflake SQL before it reaches Cube — %s", async (sql) => {
    expect(
      await runCommand("warehouse.query", { sql }, as("omar@acme.com", "snowflake")),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(cube.queries).toEqual([]);
    expect(cube.metaReads).toEqual([]);
    expect(await readdir(drafts)).toEqual([]);
  });

  it("reads Snowflake table and column metadata and still runs both DuckDB dialects", async () => {
    for (const [kind, sql] of [
      ["snowflake", "select table_name from information_schema.tables order by 1"],
      ["snowflake", "select column_name from DEV.information_schema.columns"],
      ["ducklake", SQL],
      ["duckdb", SQL],
    ] as const) {
      cube.replies.push(reply([]));
      expect(await runCommand("warehouse.query", { sql }, as("omar@acme.com", kind))).toEqual({
        ok: true,
        result: { rows: [], truncated: false },
      });
    }
    expect(cube.queries).toHaveLength(4);
  });

  it("refuses to check SQL in a dialect different from the Cube connection", async () => {
    const context = as("omar@acme.com", "snowflake");
    const answer = await runCommand(
      "warehouse.query",
      { sql: duplicates },
      {
        ...context,
        cube: { ...context.cube, warehouse: "duckdb" },
      },
    );
    expect(answer).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(cube.metaReads).toEqual([]);
    expect(cube.queries).toEqual([]);
  });

  it("returns a developer's rows in the query's order, as the warehouse has them", async () => {
    cube.replies.push(
      reply([
        `{"sku":"LB-01","n":2,"id":12345678901234567890,"tags":["a"],"ratio":NaN}`,
        `{"sku":"${"x".repeat(250)}","n":3,"id":1,"tags":null,"ratio":0.5}`,
      ]),
    );
    expect(await runCommand("warehouse.query", { sql: SQL }, as("omar@acme.com"))).toEqual({
      ok: true,
      result: {
        rows: [
          { sku: "LB-01", n: 2, id: "12345678901234567890", tags: ["a"], ratio: null },
          { sku: `${"x".repeat(200)}…`, n: 3, id: 1, tags: null, ratio: 0.5 },
        ],
        truncated: false,
      },
    });
    expect(cube.queries).toEqual([
      expect.objectContaining({ dimensions: [N, ROW], order: [[N, "asc"]], limit: 201 }),
    ]);
    expect(await readdir(drafts)).toEqual([]);
  });

  it("says when the query had more rows than it returns", async () => {
    cube.replies.push(reply(Array.from({ length: 201 }, (_, index) => `{"i":${String(index)}}`)));
    const answer = await runCommand("warehouse.query", { sql: SQL }, as("omar@acme.com"));
    expect(answer).toMatchObject({ ok: true, result: { truncated: true } });
    expect(answer.ok && answer.result).toHaveProperty("rows.length", 200);
  });

  it("refuses SQL that reads more than tables before Cube sees it", async () => {
    const answer = await runCommand(
      "warehouse.query",
      { sql: "select * from read_text('/proc/self/environ')" },
      as("omar@acme.com"),
    );
    expect(answer).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(cube.queries).toEqual([]);
  });

  it("also checks SQL from internal callers before sending a query to Cube", async () => {
    const error = await rejectionOf(queryWarehouse(as("omar@acme.com"), "select 1; select 2"));
    expect(error).toMatchObject({ code: "invalid_input" });
    expect(cube.queries).toEqual([]);
    expect(await readdir(drafts)).toEqual([]);
  });

  it("is for developers only, and not on a warehouse whose SQL Dipper can't check", async () => {
    for (const email of ["sam@acme.com", "li@acme.com"]) {
      expect(await runCommand("warehouse.query", { sql: SQL }, as(email))).toMatchObject({
        error: { code: "forbidden" },
      });
    }
    expect(
      await runCommand("warehouse.query", { sql: SQL }, as("omar@acme.com", "postgres")),
    ).toMatchObject({ error: { code: "not_set_up" } });
    expect(cube.queries).toEqual([]);
  });
});
