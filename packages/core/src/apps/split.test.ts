import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { runSplit } from "./run.ts";
import type { App } from "@dipper/contracts";
import { listSplitDimensions } from "./split.ts";

const APP: App = {
  id: "sales",
  title: "Sales",
  access: { visibility: "workspace" },
  inputs: { range: { type: "date_range" } },
  datasets: {
    totals: {
      measures: ["sales.net_revenue"],
      timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
      compare: true,
    },
    pinned_web: {
      measures: ["sales.net_revenue"],
      timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
      filters: [{ member: "sales.sales_channel", operator: "equals", values: ["web"] }],
      compare: true,
    },
    grouped: {
      measures: ["sales.net_revenue"],
      dimensions: ["sales.sales_channel"],
    },
    derived_ds: {
      source: "derived",
      sql: "SELECT 1 AS v",
    },
  },
  layout: [{ id: "t", type: "table", dataset: "totals" }],
};

let fake: FakeCube;
let repoDir = "";

beforeAll(async () => {
  fake = await startFakeCube();
  repoDir = await mkdtemp(join(tmpdir(), "dipper-split-test-"));
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  await mkdir(join(repoDir, "apps", "sales"), { recursive: true });
  await writeFile(join(repoDir, "access.yaml"), "groups: { everyone: [] }\n");
  await writeFile(
    join(repoDir, "model", "cubes", "sales.yml"),
    `cubes:
  - name: sales
    sql_table: lake.fct_sales
    joins:
      - name: products
        sql: "{CUBE}.product_id = {products.product_id}"
        relationship: many_to_one
    measures:
      - name: net_revenue
        type: sum
    dimensions:
      - name: sales_channel
        type: string
      - name: happened_at
        type: time
`,
  );
  await writeFile(
    join(repoDir, "model", "cubes", "products.yml"),
    `cubes:
  - name: products
    sql_table: lake.dim_products
    measures:
      - name: count
        type: count
    dimensions:
      - name: product_type
        type: string
`,
  );
});

afterAll(async () => {
  fake.close();
  if (repoDir !== "") {
    await rm(repoDir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  fake.replies.length = 0;
  fake.queries.length = 0;
  fake.members.set("everyone", [
    { name: "sales.net_revenue", kind: "measure", aggType: "sum", shortTitle: "Net revenue" },
    {
      name: "sales.sales_channel",
      kind: "dimension",
      type: "string",
      shortTitle: "Sales channel",
    },
    { name: "sales.region", kind: "dimension", type: "string", shortTitle: "Region" },
    {
      name: "sales.customer_email",
      kind: "dimension",
      type: "string",
      shortTitle: "Customer email",
      meta: { pii: true },
    },
    {
      name: "sales.internal_flag",
      kind: "dimension",
      type: "string",
      shortTitle: "Internal flag",
      meta: { unlisted: true },
    },
    { name: "sales.happened_at", kind: "dimension", type: "time", shortTitle: "Sale date" },
    {
      name: "products.product_type",
      kind: "dimension",
      type: "string",
      shortTitle: "Product type",
    },
    { name: "orders.unjoined_dim", kind: "dimension", type: "string", shortTitle: "Unjoined" },
  ]);
  fake.cubeWording.set("sales", { title: "Sales" });
  fake.cubeWording.set("products", { title: "Products" });
  fake.cubeWording.set("orders", { title: "Orders" });
});

const context = (withRepo = true): Context => ({
  person: {
    email: "sam@acme.com",
    role: "viewer",
    admin: false,
    support: false,
    groups: ["everyone"],
  },
  cube: fake.cube,
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir: withRepo ? repoDir : "/nowhere",
  now: () => new Date("2026-11-18T14:00:00Z"),
  surface: { name: "web", via: "session" },
});

function splitReply(dimension: string, entries: readonly (readonly [string, string])[]) {
  return {
    annotation: {
      measures: { "sales.net_revenue": { title: "Net revenue", type: "number" } },
      dimensions: { [dimension]: { title: dimension, type: "string" } },
      timeDimensions: {},
    },
    data: entries.map(([dim, val]) => ({ [dimension]: dim, "sales.net_revenue": val })),
  };
}

describe("listSplitDimensions", () => {
  it("lists same-cube and joined-cube dimensions while excluding time, pii, unlisted, and pinned ones", async () => {
    const result = await listSplitDimensions(context(), { app: APP, dataset: "totals" });
    expect(result.dimensions).toEqual([
      { name: "sales.region", title: "Region", cube: "sales", cubeTitle: "Sales" },
      {
        name: "sales.sales_channel",
        title: "Sales channel",
        cube: "sales",
        cubeTitle: "Sales",
      },
      {
        name: "products.product_type",
        title: "Product type",
        cube: "products",
        cubeTitle: "Products",
      },
    ]);

    const pinned = await listSplitDimensions(context(), { app: APP, dataset: "pinned_web" });
    expect(pinned.dimensions.map((d) => d.name)).toEqual(["sales.region", "products.product_type"]);

    await expect(listSplitDimensions(context(), { app: APP, dataset: "grouped" })).resolves.toEqual(
      { dimensions: [] },
    );
    await expect(
      listSplitDimensions(context(), { app: APP, dataset: "derived_ds" }),
    ).resolves.toEqual({ dimensions: [] });
  });
});

describe("runSplit and slice filters", () => {
  it("runs a split with comparison and preserves authored + literal slice filters without $ref expansion", async () => {
    const range = {
      operator: "between",
      start: "2026-11-09",
      end: "2026-11-15",
      compare: "previous_period",
    };
    const replyFn = (query: unknown) =>
      JSON.stringify(query).includes("2026-11-09")
        ? splitReply("products.product_type", [
            ["Apparel", "800"],
            ["Footwear", "200"],
          ])
        : splitReply("products.product_type", [
            ["Apparel", "700"],
            ["Footwear", "180"],
          ]);
    fake.replies.push(replyFn, replyFn);

    const result = await runSplit(
      context(),
      {
        app: APP,
        dataset: "pinned_web",
        inputs: { range },
        slice: [{ member: "sales.region", value: "$range" }],
      },
      "products.product_type",
    );

    expect(result.current.rows).toEqual([
      { "products.product_type": "Apparel", "sales.net_revenue": 800 },
      { "products.product_type": "Footwear", "sales.net_revenue": 200 },
    ]);
    expect(result.comparison?.rows).toEqual([
      { "products.product_type": "Apparel", "sales.net_revenue": 700 },
      { "products.product_type": "Footwear", "sales.net_revenue": 180 },
    ]);
    expect(fake.queries[0]).toMatchObject({
      measures: ["sales.net_revenue"],
      dimensions: ["products.product_type"],
      filters: [
        { member: "sales.sales_channel", operator: "equals", values: ["web"] },
        { member: "sales.region", operator: "equals", values: ["$range"] },
      ],
      order: [["sales.net_revenue", "desc"]],
    });
  });

  it("maps null slice values to notSet and rejects conflicting or unsplittable dataset.run calls", async () => {
    fake.replies.push(splitReply("sales.region", [["North", "100"]]));
    await runSplit(
      context(),
      {
        app: APP,
        dataset: "totals",
        inputs: {},
        slice: [{ member: "products.product_type", value: null }],
      },
      "sales.region",
    );
    expect(fake.queries[0]).toMatchObject({
      filters: [{ member: "products.product_type", operator: "notSet" }],
    });

    await writeFile(
      join(repoDir, "apps", "sales", "app.yaml"),
      `id: sales\ntitle: Sales\naccess: { visibility: workspace }\ndatasets:\n  totals: { measures: [sales.net_revenue] }\nlayout:\n  - { id: k, type: kpi, at: { x: 0, y: 0, w: 4, h: 8 }, dataset: totals, field: sales.net_revenue }\n`,
    );
    const conflict = await runCommand(
      "dataset.run",
      { app: "sales", dataset: "totals", sparkline: true, splitBy: "sales.region" },
      context(),
    );
    expect(conflict).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
