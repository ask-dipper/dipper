// Runs draft.publish of a cube against the real Cube in the local stack (compose.yaml), which reads Acme's
// disposable test repo, compiles its model again when a file there appears, and runs a
// new cube from a draft before the model holds it.
// `pnpm test:stack` starts the stack first. Each test removes the cube's file and commits that.
import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it } from "bun:test";
import { QueryResult } from "../cube/schema.ts";
import type { CubeDraft } from "../cubes/draft.ts";
import { resultOf } from "../calls/command.ts";
import { lastCommit, removeCommitted, runAs as run, stackConfig } from "../test/stack.ts";

const FILE = "model/cubes/stack_test_catalog.yml";

const REPO = stackConfig.repoDir;

/** A second cube on Acme's products mart, for everyone. */
const CATALOG = {
  mart: "dim_products",
  name: "stack_test_catalog",
  title: "Stack test catalog",
  description: "One row per variant, for the stack test.",
  dimensions: [{ column: "product_type", title: "Stack test product type", type: "string" }],
  metrics: [
    {
      title: "Stack test variants",
      description: "Variants in the catalog, for the stack test.",
      type: "count",
      format: "number",
      better: "higher",
    },
  ],
  groups: ["everyone"],
} satisfies CubeDraft;

const CUBE = { cube: "stack_test_catalog" };
const CUBE_DRAFT = { kind: "cube", name: CUBE.cube };
const VARIANTS = "stack_test_catalog.stack_test_variants";

afterEach(async () => {
  await removeCommitted(FILE);
  // A draft a test left, such as one Cube refused. One that was published is gone already.
  await run("dev@acme.com", "draft.discard", { kind: "cube", name: CUBE.cube });
});

describe("draft.publish of a cube against Cube", () => {
  it("publishes SQL over a warehouse table without a dbt model and checks the key", async () => {
    const table = "lake.pipelines.coverage";
    const email = "dev@acme.com";
    const catalog = await run(email, "warehouse.catalog", { table, profile: "source" });
    expect(catalog.ok ? JSON.stringify(catalog.result) : catalog.error.message).toMatch(
      /"row_count":\d+/,
    );
    const drafted = await run(email, "cube.draft", {
      ...CATALOG,
      table,
      mart: "coverage",
      primary_key: "source",
      warehouse: {
        columns: [{ name: "source", pii: false, type: "VARCHAR" }],
        expressions: { source: "upper(source)" },
        where: "source is not null",
      },
      dimensions: [{ column: "source", title: "Stack test source", type: "string" }],
    });
    expect(drafted).toMatchObject({ ok: true, result: { key: { tested: false } } });
    expect(await run(email, "draft.preview", CUBE_DRAFT)).toMatchObject({ ok: true });
    expect(await run(email, "draft.publish", CUBE_DRAFT)).toMatchObject({ ok: true });
    expect(
      await run("sam@acme.com", "query.run", {
        measures: [VARIANTS],
        dimensions: ["stack_test_catalog.source"],
      }),
    ).toMatchObject({ ok: true });
  });
  it("adds a cube that Cube then answers for", async () => {
    const drafted = await run("dev@acme.com", "cube.draft", CATALOG);
    expect(drafted).toMatchObject({ ok: true, result: { key: { column: "shopify_variant_id" } } });
    expect(await run("dev@acme.com", "draft.publish", CUBE_DRAFT)).toMatchObject({
      ok: true,
      result: { name: "stack_test_catalog", file: FILE },
    });
    expect(await lastCommit()).toBe('Add cube "Stack test catalog"');
    const answer = await run("sam@acme.com", "query.run", {
      measures: [VARIANTS],
      dimensions: ["stack_test_catalog.product_type"],
    });
    const rows = JSON.stringify(answer.ok ? answer.result : answer.error);
    expect(rows).toMatch(/"stack_test_catalog\.stack_test_variants":\d+/);
  });

  it("saves nothing when the key repeats, and Cube keeps answering", async () => {
    const commit = await lastCommit();
    // dbt doesn't test product_type as unique, and many variants share one.
    await run("dev@acme.com", "cube.draft", { ...CATALOG, primary_key: "product_type" });
    const published = await run("dev@acme.com", "draft.publish", CUBE_DRAFT);
    expect(published.ok ? "" : published.error.message).toMatch(
      /^product_type isn't different on every row of dim_products: its \d+ rows hold \d+ values\./,
    );
    expect(existsSync(join(REPO, FILE))).toBe(false);
    expect(await lastCommit()).toBe(commit);
    const answer = await run("sam@acme.com", "query.run", { measures: ["products.count"] });
    expect(answer.ok).toBe(true);
  });
});

describe("cube.remove against Cube", () => {
  it("removes a cube with its file, once Cube runs the model with the file empty", async () => {
    await run("dev@acme.com", "cube.draft", CATALOG);
    await run("dev@acme.com", "draft.publish", CUBE_DRAFT);
    expect(await run("dev@acme.com", "cube.remove", CUBE)).toMatchObject({
      ok: true,
      result: { name: "stack_test_catalog", file: FILE },
    });
    expect(existsSync(join(REPO, FILE))).toBe(false);
    expect(await lastCommit()).toBe('Remove cube "Stack test catalog"');
    const answer = await run("sam@acme.com", "query.run", { measures: ["products.count"] });
    expect(answer.ok).toBe(true);
  });
});

describe("cube.join against Cube", () => {
  // Margins reads the same fct_sales mart but, unlike sales, has no orders join yet.
  const JOIN = { cube: "margins", to: "orders" };

  afterEach(async () => {
    // Refused as not found when the test took the join out itself.
    await run("dev@acme.com", "cube.join.remove", JOIN);
  });

  it("previews the join dbt names, adds it once Cube crosses it, and removes it again", async () => {
    const commit = await lastCommit();
    expect(await run("dev@acme.com", "cube.join.preview", JOIN)).toMatchObject({
      ok: true,
      result: {
        sql: "{CUBE}.shopify_order_id = {orders}.shopify_order_id",
        key: { column: "shopify_order_id", tested: true },
      },
    });
    expect(await lastCommit()).toBe(commit);
    expect(await run("dev@acme.com", "cube.join.add", JOIN)).toMatchObject({ ok: true });
    expect(await lastCommit()).toBe("Join margins to orders");
    expect(await run("dev@acme.com", "cube.join.remove", JOIN)).toMatchObject({
      ok: true,
      result: { file: "model/cubes/margins.yml" },
    });
    expect(await lastCommit()).toBe("Remove the join from margins to orders");
  });
});

describe("a managed view against Cube", () => {
  const viewFile = "model/views/stack_test_sales.yml";
  const view = {
    measures: ["stack_test_sales.revenue"],
    dimensions: ["stack_test_sales.product_type"],
    order: [["stack_test_sales.product_type", "asc"]],
  };

  afterEach(async () => {
    if (existsSync(join(REPO, viewFile))) {
      await unlink(join(REPO, viewFile));
    }
  });

  it("publishes, updates, and removes a view whose audience sees the source totals", async () => {
    const named = { view: "stack_test_sales" };
    const definition = {
      name: named.view,
      title: "Sales analysis",
      description: "Revenue by product type.",
      groups: ["finance"],
      paths: [
        { path: "sales", fields: [{ name: "net_revenue", alias: "revenue" }] },
        { path: "sales.products", fields: [{ name: "product_type" }] },
      ],
    };
    expect(await run("dev@acme.com", "cube.view.draft", definition)).toMatchObject({
      ok: true,
    });
    const preview = await run("dev@acme.com", "draft.preview", {
      kind: "cube.view",
      name: named.view,
    });
    expect(resultOf(preview)).toMatchObject({ version: 1, changes: false, groups: ["finance"] });
    expect(existsSync(join(REPO, viewFile))).toBe(false);
    expect(
      await run("dev@acme.com", "draft.publish", {
        kind: "cube.view",
        name: named.view,
        version: 1,
      }),
    ).toMatchObject({ ok: true });
    const actual = await run("maya@acme.com", "query.run", view);
    const source = await run("maya@acme.com", "query.run", {
      measures: ["sales.net_revenue"],
      dimensions: ["products.product_type"],
      order: [["products.product_type", "asc"]],
    });
    if (!actual.ok || !source.ok) {
      throw new Error(JSON.stringify({ actual, source }));
    }
    if (!Value.Check(QueryResult, actual.result) || !Value.Check(QueryResult, source.result)) {
      throw new Error("Expected two Cube query results.");
    }
    expect(source.result.rows.length).toBeGreaterThan(0);
    expect(source.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(actual.asOf).toBe(source.asOf);
    expect(actual.result.rows).toEqual<Record<string, unknown>[]>(
      source.result.rows.map((row) => ({
        "stack_test_sales.revenue": row["sales.net_revenue"],
        "stack_test_sales.product_type": row["products.product_type"],
      })),
    );
    expect(await run("sam@acme.com", "query.run", view)).toMatchObject({ ok: false });
    const allowedDiscovery = await run("maya@acme.com", "discover", { text: "net revenue" });
    expect(JSON.stringify(allowedDiscovery)).toContain("stack_test_sales.revenue");
    const discover = await run("sam@acme.com", "discover", { text: "net revenue" });
    expect(discover.ok).toBe(true);
    expect(JSON.stringify(discover)).not.toContain("stack_test_sales");
    const remove = await run("dev@acme.com", "cube.join.remove", { cube: "sales", to: "products" });
    expect(remove).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(remove)).toContain(
      "View stack_test_sales: sales no longer joins products as many-to-one",
    );
    const title = "Sales by product";
    expect(await run("dev@acme.com", "cube.view.draft", { ...definition, title })).toMatchObject({
      ok: true,
      result: { changes: true },
    });
    expect(
      await run("dev@acme.com", "draft.publish", { kind: "cube.view", name: named.view }),
    ).toMatchObject({
      ok: true,
      result: { title, changes: true },
    });
    expect(await run("dev@acme.com", "cube.view.remove", named)).toMatchObject({
      ok: true,
    });
    expect(existsSync(join(REPO, viewFile))).toBe(false);
    expect(await run("maya@acme.com", "query.run", view)).toMatchObject({ ok: false });
  }, 90_000);
});

describe("draft.preview of a cube against Cube", () => {
  it("counts a key of several columns joined, which no one column of the mart needs to be", async () => {
    // A variant's own id with its product's type: different on every row together.
    const key = ["product_type", "shopify_variant_id"];
    const drafted = await run("dev@acme.com", "cube.draft", { ...CATALOG, primary_key: key });
    expect(drafted).toMatchObject({
      ok: true,
      result: { key: { column: "product_type, shopify_variant_id", tested: false } },
    });
    const preview = await run("dev@acme.com", "draft.preview", CUBE_DRAFT);
    const count = /"keyCount":\{"rows":(\d+),"keys":(\d+)\}/.exec(
      JSON.stringify(preview.ok ? preview.result : preview.error),
    );
    expect(count?.[1]).toBeDefined();
    expect(count?.[1]).toBe(count?.[2]);
  });

  it("runs a cube nobody has published, and leaves the model as it was", async () => {
    const commit = await lastCommit();
    await run("dev@acme.com", "cube.draft", CATALOG);
    const preview = await run("dev@acme.com", "draft.preview", CUBE_DRAFT);
    const text = JSON.stringify(preview.ok ? preview.result : preview.error);
    expect(text).toMatch(/"stack_test_catalog\.stack_test_variants":\d+/);
    expect(existsSync(join(REPO, FILE))).toBe(false);
    expect(await lastCommit()).toBe(commit);
    const live = await run("sam@acme.com", "query.run", { measures: [VARIANTS] });
    expect(live.ok).toBe(false);
  });
});
