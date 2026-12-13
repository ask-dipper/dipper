// model.rename of a cube (concept/metrics.md#renaming-a-cube), over a made-up client repo and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { memoryAlerts } from "../alerts/store.ts";
import { readApp } from "../apps/files.ts";
import { runDataset } from "../apps/run.ts";
import { placedComponents } from "../apps/tree.ts";
import type { Context, Envelope } from "../command.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { hashOf } from "../apps/drafts/replay.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { memoryHomeMetrics } from "../home/metrics.ts";
import { fixtureRepo, logOf, NOW, SALES } from "./client-repo.ts";
import {
  authorIn,
  BIG,
  cubeRuns,
  ORDERS,
  ordersIn,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

/** Omar, a developer, in a new repo: orders, which the sales app shows and which joins products. */
async function omar(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const read = async (repoDir: string, file: string): Promise<string> =>
  readFile(join(repoDir, file), "utf8");

const PURCHASES = { kind: "cube", name: "orders", to: "purchases" };

/** Commits a view file to the repo, as someone who wrote it there. */
async function addView(repoDir: string, file: string, view: string): Promise<void> {
  await mkdir(join(repoDir, "model/views"), { recursive: true });
  await writeFile(join(repoDir, file), view);
  await git(repoDir, ["add", file]);
  await git(repoDir, [
    "-c",
    "user.name=Setup",
    "-c",
    "user.email=setup@acme.com",
    "commit",
    "--quiet",
    "--message=Add view",
  ]);
}

/** A view someone wrote by hand: no mark of Dipper's, prefixes, and SQL that names a cube. */
const BY_HAND = `# Written by hand.
views:
  - name: order_summary
    cubes:
      - join_path: orders # The root.
        includes: [count, { name: cogs, alias: orders }]
      - join_path: orders
        prefix: true
        includes: "*"
        excludes: [email]
      - { join_path: orders, prefix: true, alias: sold, includes: [cogs] }
      - { join_path: "orders.products", prefix: true, includes: [count] }
    measures:
      - name: share
        sql: "{orders.count} / NULLIF({orders_cogs}, 0)"
        type: number
      - name: cost_in_dollars
        sql: "{orders} / 100" # The view's own field, named like the cube.
        type: number
`;

describe("model.rename of a cube", () => {
  it("rewrites a managed view path without changing its query names", async () => {
    const { repoDir, who } = await omar();
    const file = "model/views/order_summary.yml";
    const view = `views:
  - name: order_summary
    meta: { made_in_dipper: true }
    cubes: [{ join_path: orders, includes: [count] }]
    access_policy: [{ group: everyone, member_level: { includes: [count] } }]
`;
    await addView(repoDir, file, view);
    cubeRuns(fake, "purchases.count");
    expect(await runCommand("model.rename", PURCHASES, who)).toMatchObject({ ok: true });
    expect(await read(repoDir, file)).toBe(
      view.replace("join_path: orders", "join_path: purchases"),
    );
  });

  it("rewrites a view written by hand, keeping the names its fields are queried by", async () => {
    const { repoDir, who } = await omar();
    const file = "model/views/order_summary.yml";
    await addView(repoDir, file, BY_HAND);
    cubeRuns(fake, "purchases.count");
    expect(await runCommand("model.rename", PURCHASES, who)).toMatchObject({
      ok: true,
      result: { files: ["model/cubes/orders.yml", file, "apps/sales/app.yaml"] },
    });
    expect(await read(repoDir, file)).toBe(
      BY_HAND.replace("join_path: orders # The root.", "join_path: purchases # The root.")
        // Its fields were orders_count and so on, so the path keeps the old name as its prefix.
        .replace(
          "join_path: orders\n        prefix: true",
          "join_path: purchases\n        alias: orders\n        prefix: true",
        )
        .replace(
          "{ join_path: orders, prefix: true, alias: sold",
          "{ join_path: purchases, prefix: true, alias: sold",
        )
        .replace('join_path: "orders.products"', "join_path: purchases.products")
        .replace("{orders.count}", "{purchases.count}"),
    );
  });

  it("gives a prefixed path the old name as its alias, on one line or several", async () => {
    const { repoDir, who } = await omar();
    const file = "model/views/catalog.yml";
    const view = `views:
  - name: catalog
    cubes:
      - { join_path: orders.products, prefix: true, includes: "*" }
      - includes: "*"
        prefix: true
        join_path: products
`;
    await addView(repoDir, file, view);
    cubeRuns(fake, "items.count");
    const renamed = await runCommand(
      "model.rename",
      { kind: "cube", name: "products", to: "items" },
      who,
    );
    expect(text(renamed)).toContain(file);
    expect(await read(repoDir, file)).toBe(
      view
        .replace("join_path: orders.products,", "join_path: orders.items, alias: products,")
        .replace(
          "        join_path: products\n",
          "        join_path: items\n        alias: products\n",
        ),
    );
  });

  it("renames the cube in its file and in the app that shows its metrics, in one commit", async () => {
    const { repoDir, who } = await omar();
    cubeRuns(fake, "purchases.count");
    expect(await runCommand("model.rename", PURCHASES, who)).toEqual({
      ok: true,
      result: {
        name: "purchases",
        was: "orders",
        title: "orders",
        files: ["model/cubes/orders.yml", "apps/sales/app.yaml"],
        also: [],
      },
    });
    // Only the cube's own name moves: its table, its members, and its file's name stay.
    expect(await ordersIn(repoDir)).toBe(ORDERS.replace("- name: orders", "- name: purchases"));
    expect(await read(repoDir, "apps/sales/app.yaml")).toBe(
      SALES.replaceAll("orders.c", "purchases.c"),
    );
    const log = await logOf(repoDir);
    expect(log[0]).toBe("omar@acme.com: Rename cube orders to purchases");
    expect(log).toHaveLength(3);
    expect(JSON.stringify(fake.queries)).toContain("purchases.count");
  });

  it("renames it in the joins and SQL of the cubes that name it", async () => {
    const { repoDir, who } = await omar();
    cubeRuns(fake, "items.count");
    const renamed = await runCommand(
      "model.rename",
      { kind: "cube", name: "products", to: "items" },
      who,
    );
    expect(renamed).toMatchObject({
      ok: true,
      result: { files: ["model/cubes/products.yml", "model/cubes/orders.yml"] },
    });
    expect(await ordersIn(repoDir)).toBe(
      ORDERS.replace("- name: products", "- name: items").replace(
        "{products.variant_id}",
        "{items.variant_id}",
      ),
    );
    expect(await read(repoDir, "model/cubes/products.yml")).toContain("- name: items\n");
  });

  it("renames its metrics in the alerts and Home choices Dipper keeps, and says so", async () => {
    const { who } = await omar();
    const homeChoices = memoryHomeMetrics();
    await homeChoices.set("li@acme.com", ["orders.count", "products.count"], NOW);
    const alerts = memoryAlerts();
    await alerts.create({
      id: "a1",
      owner: "maya@acme.com",
      name: "Orders fell",
      note: "Watches orders.count, not reorders.count or orders.country.",
      query: { measures: ["orders.count"] },
      sql: "",
      schedule: "0 9 * * *",
      channel: "email",
      options: {},
      app: null,
      state: "active",
      pausedReason: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    cubeRuns(fake, "purchases.count");
    const renamed = await runCommand("model.rename", PURCHASES, { ...who, homeChoices, alerts });
    expect(renamed).toMatchObject({
      ok: true,
      result: { also: ['maya@acme.com\'s alert "Orders fell"', "people's Home"] },
    });
    expect(await homeChoices.get("li@acme.com")).toEqual(["purchases.count", "products.count"]);
    expect(await alerts.get("a1")).toMatchObject({
      query: { measures: ["purchases.count"] },
      note: "Watches purchases.count, not reorders.count or orders.country.",
    });
  });

  it("refuses a name the model has, its own name, and a cube with a draft on it", async () => {
    const { repoDir, who } = await omar();
    const rename = async (input: unknown): Promise<string> =>
      text(await runCommand("model.rename", input, who));
    expect(await rename({ kind: "cube", name: "orders", to: "visits" })).toBe(
      "The model already has a cube named visits, or a draft of one. Pick another name.",
    );
    expect(await rename({ kind: "cube", name: "orders", to: "orders" })).toBe(
      "orders already has that name.",
    );
    await runCommand("metric.draft", BIG, who);
    expect(await rename(PURCHASES)).toBe(
      "orders has the draft of the metric orders.big_orders. Publish or discard it first, since a draft is kept by the cube's name.",
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
  });

  it("names the dimension and metric drafts that need the cube's current name", async () => {
    const repoDir = await repoWithMarts();
    const who = authorIn(fake, "omar@acme.com", repoDir);
    const dimension = { cube: "orders", title: "Ordered at", column: "ordered_at", type: "time" };
    await runCommand("dimension.draft", dimension, who);
    await runCommand("metric.draft", BIG, who);
    expect(text(await runCommand("model.rename", PURCHASES, who))).toBe(
      "orders has the draft of the metric orders.big_orders, the draft of the dimension orders.ordered_at. Publish or discard them first, since a draft is kept by the cube's name.",
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
  });

  it("refuses a name that isn't the shape its kind's names have", async () => {
    const { repoDir, who } = await omar();
    const rename = async (input: unknown): Promise<string> =>
      text(await runCommand("model.rename", input, who));
    expect(await rename({ ...PURCHASES, name: "orders.count" })).toBe(
      "orders.count isn't a cube's name in queries, which looks like orders.",
    );
    expect(await rename({ kind: "metric", name: "orders", to: "cost" })).toBe(
      "orders isn't a metric's name in queries, which looks like orders.cogs.",
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
  });

  it("changes nothing when Cube can't run it, and is for the people who may change the model", async () => {
    const { repoDir, who } = await omar();
    fake.replies.push({ error: "Compile error" });
    const failed = await runCommand("model.rename", PURCHASES, who);
    expect(text(failed)).toContain("Cube couldn't run purchases, so nothing was renamed.");
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect(await read(repoDir, "apps/sales/app.yaml")).toBe(SALES);
    const sam = { ...who, ...authorIn(fake, "sam@acme.com", repoDir) };
    const refused = await runCommand("model.rename", PURCHASES, sam);
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("renames sales and sales.happened_at on Acme so the products app's derived SQL and labels resolve and run", async () => {
    const repoDir = await fixtureRepo();
    await git(repoDir, ["init", "--quiet"]);
    await git(repoDir, ["add", "."]);
    await git(repoDir, [
      "-c",
      "user.name=Setup",
      "-c",
      "user.email=setup@acme.com",
      "commit",
      "--quiet",
      "--message=Start",
    ]);
    const dev = authorIn(fake, "omar@acme.com", repoDir);
    cubeRuns(fake, "revenue.net_revenue");
    expect(
      await runCommand("model.rename", { kind: "cube", name: "sales", to: "revenue" }, dev),
    ).toMatchObject({ ok: true });

    fake.members
      .get("everyone")
      ?.push({ name: "revenue.sold_at", kind: "dimension", type: "time" });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{ "revenue.sold_at": "2026-11-01" }],
    });
    expect(
      await runCommand(
        "model.rename",
        { kind: "dimension", name: "revenue.happened_at", to: "sold_at" },
        dev,
      ),
    ).toMatchObject({ ok: true });

    const yaml = await read(repoDir, "apps/products/app.yaml");
    expect(yaml).not.toMatch(/(?<![\w.])sales[._]/);
    expect(yaml).not.toContain("happened_at");
    expect(yaml).toContain("labels: { revenue.sold_at.week: Week,");

    const checked = await readApp(repoDir, "products", dev.weekStart);
    expect(checked?.ok).toBe(true);
    if (checked?.ok !== true) {
      throw new Error("Expected products app to validate cleanly");
    }
    const { app } = checked;
    fake.members.set("everyone", [
      { name: "revenue.net_revenue", kind: "measure", aggType: "sum" },
      { name: "revenue.units", kind: "measure", aggType: "sum" },
      { name: "revenue.refund_rate", kind: "measure", aggType: "number" },
      { name: "revenue.discount_rate", kind: "measure", aggType: "number" },
      { name: "revenue.product", kind: "dimension", type: "string" },
      { name: "revenue.sales_channel", kind: "dimension", type: "string" },
      { name: "revenue.sold_at", kind: "dimension", type: "time", granularities: ["week_sunday"] },
    ]);

    const topProductsReply = {
      annotation: {
        measures: {
          "revenue.net_revenue": { title: "Net revenue", type: "number" },
          "revenue.units": { title: "Units", type: "number" },
          "revenue.refund_rate": { title: "Refund rate", type: "number" },
          "revenue.discount_rate": { title: "Discount rate", type: "number" },
        },
        dimensions: { "revenue.product": { title: "Product", type: "string" } },
        timeDimensions: {},
      },
      data: [
        {
          "revenue.product": "Cedar Soap",
          "revenue.net_revenue": "120",
          "revenue.units": "4",
          "revenue.refund_rate": "0.02",
          "revenue.discount_rate": "0.05",
        },
      ],
    };
    fake.replies.push(topProductsReply, topProductsReply);
    const pages = await runDataset(dev, { app, dataset: "product_pages", inputs: {} });
    expect(pages.columns.map(({ name }) => name)).toEqual([
      "image",
      "revenue.product",
      "page",
      "revenue.net_revenue",
      "revenue.units",
      "share",
    ]);
    expect(pages.current.rows).toHaveLength(1);

    fake.replies.push({
      annotation: {
        measures: { "revenue.net_revenue": { title: "Net revenue", type: "number" } },
        dimensions: { "revenue.sales_channel": { title: "Sales channel", type: "string" } },
        timeDimensions: {
          "revenue.sold_at.week": { title: "Sale date", type: "time", granularity: "week" },
        },
      },
      data: [
        {
          "revenue.sold_at.week": "2026-11-02T00:00:00.000",
          "revenue.sales_channel": "web",
          "revenue.net_revenue": "120",
        },
        {
          "revenue.sold_at.week": "2026-11-02T00:00:00.000",
          "revenue.sales_channel": "pos",
          "revenue.net_revenue": "80",
        },
      ],
    });
    const weeks = await runDataset(dev, { app, dataset: "weeks_by_channel", inputs: {} });
    expect(weeks.columns.map(({ name }) => name)).toEqual(["revenue.sold_at.week", "web", "pos"]);
    expect(weeks.current.rows).toContainEqual({
      "revenue.sold_at.week": "2026-11-02T00:00:00.000",
      web: 120,
      pos: 80,
    });
    const weeksTable = placedComponents(app).find(
      ({ component }) => component.id === "weeks_by_channel",
    )?.component;
    expect(weeksTable).toMatchObject({ labels: { "revenue.sold_at.week": "Week" } });
  });

  it("preserves dataset table names in pending app draft derived SQL when renaming a cube", async () => {
    const { repoDir, who } = await omar();
    const baseApp = `id: sales
title: Sales
access: { visibility: workspace }
datasets:
  orders_count: { measures: [orders.count, orders.cogs] }
layout: []
`;
    await writeFile(join(repoDir, "apps", "sales", "app.yaml"), baseApp);
    await git(repoDir, [
      "-c",
      "user.name=Setup",
      "-c",
      "user.email=setup@acme.com",
      "commit",
      "--quiet",
      "--all",
      "--message=Use orders_count dataset",
    ]);
    const drafts = memoryAppDrafts();
    await drafts.update("sales", 0, {
      app: "sales",
      base: { text: baseApp, hash: hashOf(baseApp) },
      entries: [
        {
          id: "e1",
          by: "li@acme.com",
          at: NOW,
          kind: "op",
          op: {
            op: "dataset.add",
            name: "derived_summary",
            dataset: {
              source: "derived",
              sql: "SELECT count(*) AS n, sum(orders_cogs) AS total FROM orders_count",
            },
          },
        },
      ],
      createdAt: NOW,
      createdBy: "li@acme.com",
      updatedAt: NOW,
    });
    cubeRuns(fake, "purchases.count");
    expect(await runCommand("model.rename", PURCHASES, { ...who, drafts })).toMatchObject({
      ok: true,
    });
    const updated = (await drafts.get("sales")).draft;
    const entry = updated?.entries[0];
    expect(entry).toMatchObject({
      kind: "op",
      op: {
        op: "dataset.add",
        name: "derived_summary",
        dataset: {
          source: "derived",
          sql: "SELECT count(*) AS n, sum(purchases_cogs) AS total FROM orders_count",
        },
      },
    });
  });
});
