// Runs draft.publish of a cube against the real Cube in the local stack (compose.yaml), which reads Acme's
// disposable test repo, compiles its model again when a file there appears, and runs a
// new cube from a draft before the model holds it.
// `pnpm test:stack` starts the stack first. Each test removes the cube's file and commits that.
import { existsSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { QueryResult } from "../cube/schema.ts";
import type { CubeDraft } from "../cubes/draft.ts";
import { commitFile, git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";

const FILE = "model/cubes/stack_test_catalog.yml";

const config = readTestStack();
const REPO = config.repoDir;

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

async function run(email: string, command: string, input: unknown) {
  return runCommand(
    command,
    input,
    await contextFor(config, email, { name: "cli", via: "process", scope: "write" }),
  );
}

const lastCommit = async () => (await git(REPO, ["log", "-1", "--format=%s"])).trim();

afterEach(async () => {
  if (existsSync(join(REPO, FILE))) {
    await unlink(join(REPO, FILE));
    await commitFile(REPO, FILE, { author: "setup@acme.com", message: "Undo the stack test" });
  }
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

describe("cube.join on a composite key against Cube", () => {
  const MARTS = "transform/models/join_stack_fixture.yml";
  const SHIPMENTS = "stack_test_shipments";
  const SERVICES = "stack_test_services";
  const REGIONS = "stack_test_regions";
  const VIEW = "stack_test_shipments_by_region";
  const VIEW_FILE = `model/views/${VIEW}.yml`;
  const AMOUNT = `${SHIPMENTS}.stack_test_shipment_amount`;
  const SERVICE = `${SERVICES}.label`;
  const JOIN = { cube: SHIPMENTS, to: SERVICES };
  const PAIRS = [
    { column: "region_code", to_column: "region_code" },
    { column: "service_code", to_column: "service_code" },
  ];

  async function publish(draft: CubeDraft): Promise<void> {
    const drafted = await run("dev@acme.com", "cube.draft", draft);
    if (!drafted.ok) {
      throw new Error(drafted.error.message);
    }
    const published = await run("dev@acme.com", "draft.publish", {
      kind: "cube",
      name: draft.name,
    });
    if (!published.ok) {
      throw new Error(published.error.message);
    }
  }

  afterEach(async () => {
    if (existsSync(join(REPO, VIEW_FILE))) {
      await unlink(join(REPO, VIEW_FILE));
      await commitFile(REPO, VIEW_FILE, {
        author: "setup@acme.com",
        message: "Undo the stack view",
      });
    }
    await run("dev@acme.com", "draft.discard", { kind: "cube.view", name: VIEW });
    for (const cube of [SHIPMENTS, SERVICES, REGIONS]) {
      const file = `model/cubes/${cube}.yml`;
      if (existsSync(join(REPO, file))) {
        await unlink(join(REPO, file));
        await commitFile(REPO, file, { author: "setup@acme.com", message: "Undo the stack test" });
      }
      await run("dev@acme.com", "draft.discard", { kind: "cube", name: cube });
    }
    if (existsSync(join(REPO, MARTS))) {
      await unlink(join(REPO, MARTS));
    }
  });

  async function expectRegionalView(): Promise<void> {
    await publish({
      ...CATALOG,
      mart: "join_regions",
      table: "lake.marts.join_regions",
      name: REGIONS,
      title: "Stack test regions",
      dimensions: [{ column: "region_name", title: "Stack test shipment region", type: "string" }],
      metrics: [
        {
          title: "Stack test region count",
          description: "Number of service regions.",
          type: "count",
          format: "number",
          better: "higher",
        },
      ],
    });
    expect(
      await run("dev@acme.com", "cube.join.add", {
        cube: SERVICES,
        to: REGIONS,
        column: "region_code",
        to_column: "region_code",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await run("dev@acme.com", "cube.view.draft", {
        name: VIEW,
        title: "Shipments by region",
        description: "Shipment amount by service region.",
        groups: ["everyone"],
        paths: [
          { path: SHIPMENTS, fields: [{ name: "stack_test_shipment_amount", alias: "total" }] },
          { path: `${SHIPMENTS}.${SERVICES}.${REGIONS}`, fields: [{ name: "region_name" }] },
        ],
      }),
    ).toMatchObject({ ok: true });
    const published = await run("dev@acme.com", "draft.publish", {
      kind: "cube.view",
      name: VIEW,
      version: 1,
    });
    if (!published.ok) {
      throw new Error(published.error.message);
    }
    const total = `${VIEW}.total`;
    const region = `${VIEW}.region_name`;
    expect(
      await run("sam@acme.com", "query.run", {
        measures: [total],
        dimensions: [region],
        order: [[total, "desc"]],
      }),
    ).toMatchObject({
      ok: true,
      result: {
        rows: [
          { [region]: "East", [total]: 34 },
          { [region]: "West", [total]: 13 },
          { [region]: null, [total]: 5 },
          { [region]: "Partner", [total]: 3 },
        ],
      },
    });
  }

  it("checks composite keys and keeps unmatched shipments in a two-hop view", async () => {
    await writeFile(
      join(REPO, MARTS),
      `models:
  - name: join_shipments
    columns:
      - { name: id, data_tests: [unique, not_null] }
      - { name: region_code }
      - { name: service_code }
      - { name: mixed_code }
      - { name: amount }
  - name: join_services
    columns:
      - { name: id, data_tests: [unique, not_null] }
      - { name: region_code }
      - { name: service_code }
      - { name: mixed_code }
      - { name: nullable_service_code }
      - { name: label }
  - name: join_regions
    columns:
      - { name: id, data_tests: [unique, not_null] }
      - { name: region_code, data_tests: [unique] }
      - { name: region_name }
`,
    );
    await publish({
      mart: "join_shipments",
      table: "lake.marts.join_shipments",
      name: SHIPMENTS,
      title: "Stack test shipments",
      description: "One row per shipment.",
      dimensions: [],
      metrics: [
        {
          title: "Stack test shipment amount",
          description: "Total shipment amount.",
          type: "sum",
          sql: "amount",
          format: "number",
          better: "higher",
        },
      ],
      groups: ["everyone"],
    });
    await publish({
      ...CATALOG,
      mart: "join_services",
      table: "lake.marts.join_services",
      name: SERVICES,
      title: "Stack test shipping services",
      description: "One row per shipping service in each region.",
      dimensions: [{ column: "label", title: "Stack test shipping service", type: "string" }],
    });
    const commit = await lastCommit();
    const mixed = {
      ...JOIN,
      columns: [PAIRS[0], { column: "mixed_code", to_column: "mixed_code" }],
    };
    for (const command of ["cube.join.preview", "cube.join.add"]) {
      const result = await run("dev@acme.com", command, mixed);
      expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(result.ok ? "" : result.error.message).toContain("same warehouse type");
    }
    expect(await lastCommit()).toBe(commit);
    const refused = await run("dev@acme.com", "cube.join.add", { ...JOIN, ...PAIRS[0] });
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(refused.ok ? "" : refused.error.message).toContain("its 5 rows hold 3 values");
    const nullable = await run("dev@acme.com", "cube.join.add", {
      ...JOIN,
      columns: [PAIRS[0], { column: "service_code", to_column: "nullable_service_code" }],
    });
    expect(nullable).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(nullable.ok ? "" : nullable.error.message).toContain("its 5 rows hold 3 values");
    const preview = await run("dev@acme.com", "cube.join.preview", { ...JOIN, columns: PAIRS });
    expect(preview).toMatchObject({
      ok: true,
      result: { key: { column: "region_code, service_code", tested: false, rows: 5, values: 5 } },
    });
    expect(await lastCommit()).toBe(commit);
    expect(await run("dev@acme.com", "cube.join.add", { ...JOIN, columns: PAIRS })).toMatchObject({
      ok: true,
    });
    expect(
      await run("sam@acme.com", "query.run", {
        measures: [AMOUNT],
        dimensions: [SERVICE],
        order: [[AMOUNT, "desc"]],
      }),
    ).toMatchObject({
      ok: true,
      result: {
        rows: [
          { [SERVICE]: "East ground", [AMOUNT]: 25 },
          { [SERVICE]: "West ground", [AMOUNT]: 13 },
          { [SERVICE]: "East express", [AMOUNT]: 7 },
          { [SERVICE]: null, [AMOUNT]: 5 },
          { [SERVICE]: "Partner express", [AMOUNT]: 3 },
          { [SERVICE]: "Special ground", [AMOUNT]: 2 },
        ],
      },
    });
    await expectRegionalView();
  }, 90_000);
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
    if (!preview.ok) {
      throw new Error(preview.error.message);
    }
    expect(preview.result).toMatchObject({ version: 1, changes: false, groups: ["finance"] });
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
