// warehouse.get over made-up client repos: what everyone learns, and what only authors do. And
// warehouse.query on a fake Cube: what a developer's SELECT returns, and who may run one.
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
          { database: "lake", schema: "marts" },
          { database: "lake", schema: "pipelines", cubes: ["coverage"] },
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
      await runCommand("warehouse.query", { sql: SQL }, as("omar@acme.com", "snowflake")),
    ).toMatchObject({ error: { code: "not_set_up" } });
    expect(cube.queries).toEqual([]);
  });
});
