// model.rename of a metric, a segment, or a dimension (concept/metrics.md#renaming-one), over a
// made-up client repo and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Context, Envelope } from "../command.ts";
import { memoryAlerts } from "../alerts/store.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { hashOf } from "../apps/drafts/replay.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { memoryHomeMetrics } from "../home/metrics.ts";
import { logOf, NOW, SALES } from "./client-repo.ts";
import {
  authorIn,
  BIG,
  cubeRuns,
  ORDERS,
  ordersIn,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

/** Omar, a developer, in a new repo whose sales app shows orders.count and orders.cogs. */
async function omar(orders = ORDERS): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  if (orders !== ORDERS) {
    await writeFile(join(repoDir, "model", "cubes", "orders.yml"), orders);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--all", "--message=Change orders"]);
  }
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const read = async (repoDir: string, file: string): Promise<string> =>
  readFile(join(repoDir, file), "utf8");

const COGS = { kind: "metric", name: "orders.cogs", to: "cost" };

/** Maya's alert, before it watches anything. */
const ALERT = {
  id: "a1",
  owner: "maya@acme.com",
  name: "Costs rose",
  note: null,
  sql: "",
  schedule: "0 9 * * *",
  channel: "email" as const,
  options: {},
  app: null,
  state: "active" as const,
  pausedReason: null,
  createdAt: NOW,
  updatedAt: NOW,
};

/** A draft of the sales app with no change in it yet. */
const DRAFT = {
  app: "sales",
  entries: [],
  createdAt: NOW,
  createdBy: "li@acme.com",
  updatedAt: NOW,
};

/** Orders with metrics built from cogs, a segment, and a date. */
const BUILT = ORDERS.replace(
  "    dimensions:",
  `      - name: cogs_share
        sql: "{cogs} / NULLIF({CUBE.cogs} + {orders.cogs}, 0)"
        type: number
      - name: cogs_total
        sql: "{cogs_share}"
        type: number
    segments:
      - name: big
        sql: "{CUBE}.order_value > 200"
    dimensions:
      - name: ordered_at
        sql: ordered_at
        type: time`,
).replace("    joins:", "    meta: { date: ordered_at }\n    joins:");

describe("model.rename of a metric", () => {
  it("keeps a managed view's public field name when its source field is renamed", async () => {
    const { repoDir, who } = await omar();
    const file = "model/views/profit.yml";
    const view = `views:
  - name: profit
    meta: { made_in_dipper: true }
    cubes:
      - join_path: orders
        includes: [cogs] # The field's name stays stable for apps.
    access_policy: [{ group: finance, member_level: { includes: [cogs] } }]
`;
    await mkdir(join(repoDir, "model/views"));
    await writeFile(join(repoDir, file), view);
    await git(repoDir, ["add", file]);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Add profit view"]);
    cubeRuns(fake, "orders.cost");
    const renamed = await runCommand("model.rename", COGS, who);
    expect(renamed).toMatchObject({ ok: true });
    await expect(read(repoDir, file)).resolves.toBe(
      view.replace("includes: [cogs] #", "includes: [{ name: cost, alias: cogs }] #"),
    );
    expect((await logOf(repoDir))[0]).toBe(
      "omar@acme.com: Rename metric orders.cogs to orders.cost",
    );
  });

  it("follows the rename in a view written by hand, where it is included or left out", async () => {
    const { repoDir, who } = await omar();
    const file = "model/views/by_hand.yml";
    const view = `views:
  - name: by_hand
    cubes:
      - join_path: orders
        includes: [count, cogs]
      - join_path: orders
        prefix: true
        includes: "*"
        excludes: [cogs]
      - join_path: products
        includes: "*"
        excludes: [cogs]
`;
    await mkdir(join(repoDir, "model/views"));
    await writeFile(join(repoDir, file), view);
    await git(repoDir, ["add", file]);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Add a view by hand"]);
    cubeRuns(fake, "orders.cost");
    expect(await runCommand("model.rename", COGS, who)).toMatchObject({ ok: true });
    await expect(read(repoDir, file)).resolves.toBe(
      view
        .replace("includes: [count, cogs]", "includes: [count, { name: cost, alias: cogs }]")
        // Only the path that ends in orders: products has no cogs to rename.
        .replace("excludes: [cogs]", "excludes: [cost]"),
    );
  });

  it("renames it in its cube, the access policy, and the app that shows it, in one commit", async () => {
    const { repoDir, who } = await omar();
    cubeRuns(fake, "orders.cost");
    await expect(runCommand("model.rename", COGS, who)).resolves.toEqual({
      ok: true,
      result: {
        name: "orders.cost",
        was: "orders.cogs",
        title: "Cost of goods",
        files: ["model/cubes/orders.yml", "apps/sales/app.yaml"],
        also: [],
      },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(
      ORDERS.replace("- name: cogs", "- name: cost").replace(
        "excludes: [cogs]",
        "excludes: [cost]",
      ),
    );
    await expect(read(repoDir, "apps/sales/app.yaml")).resolves.toBe(
      SALES.replace("orders.cogs", "orders.cost"),
    );
    const log = await logOf(repoDir);
    expect(log[0]).toBe("omar@acme.com: Rename metric orders.cogs to orders.cost");
    expect(log).toHaveLength(3);
    // Cube ran it by its new name, from a draft the live model never held.
    expect(JSON.stringify(fake.queries)).toContain("orders.cost");
  });

  it("renames it in the SQL of every metric built from it, and in no longer name", async () => {
    const { repoDir, who } = await omar(BUILT);
    const products = await read(repoDir, "model/cubes/products.yml");
    const built = `${products}      - name: order_cost\n        sql: "{orders.cogs}"\n        type: number\n`;
    await writeFile(join(repoDir, "model", "cubes", "products.yml"), built);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--all", "--message=Add order cost"]);
    cubeRuns(fake, "orders.cost");
    const renamed = await runCommand("model.rename", COGS, who);
    expect(renamed).toMatchObject({
      ok: true,
      result: {
        files: ["model/cubes/orders.yml", "model/cubes/products.yml", "apps/sales/app.yaml"],
      },
    });
    const orders = await ordersIn(repoDir);
    expect(orders).toContain('sql: "{cost} / NULLIF({CUBE.cost} + {orders.cost}, 0)"');
    expect(orders).toContain("- name: cogs_share");
    expect(orders).toContain('sql: "{cogs_share}"');
    await expect(read(repoDir, "model/cubes/products.yml")).resolves.toBe(
      built.replace("{orders.cogs}", "{orders.cost}"),
    );
  });

  it("refuses a name the cube has, its own name, and a metric the cube doesn't have", async () => {
    const { repoDir, who } = await omar();
    const rename = async (input: unknown): Promise<string> =>
      text(await runCommand("model.rename", input, who));
    await expect(rename({ kind: "metric", name: "orders.cogs", to: "email" })).resolves.toBe(
      "orders already has a metric, dimension, or segment named email. Pick another name.",
    );
    await expect(rename({ kind: "metric", name: "orders.cogs", to: "cogs" })).resolves.toBe(
      "orders.cogs already has that name.",
    );
    await expect(rename({ kind: "metric", name: "orders.margin", to: "profit" })).resolves.toBe(
      "There is no metric orders.margin.",
    );
    await expect(rename({ kind: "metric", name: "orders.email", to: "address" })).resolves.toBe(
      "orders.email isn't a metric. Rename it with kind dimension.",
    );
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("refuses while a draft would change it", async () => {
    const { repoDir, who } = await omar();
    await runCommand("metric.draft", { ...BIG, name: "cogs", title: "Cost of goods" }, who);
    await expect(runCommand("model.rename", COGS, who).then(text)).resolves.toBe(
      "orders.cogs has a draft. Publish it or discard it with draft.discard first, since a draft is kept by the name.",
    );
    await runCommand("draft.discard", { kind: "metric", name: "orders.cogs" }, who);
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("renames it in the drafts, alerts, and Home choices Dipper keeps, and says which", async () => {
    const { repoDir, who } = await omar();
    const homeChoices = memoryHomeMetrics();
    await homeChoices.set("li@acme.com", ["orders.count", "orders.cogs"], NOW);
    const alerts = memoryAlerts();
    await alerts.create({ ...ALERT, query: { measures: ["orders.cogs", "orders.cogs_total"] } });
    const drafts = memoryAppDrafts();
    const base = { text: SALES, hash: hashOf(SALES) };
    await drafts.update("sales", 0, { ...DRAFT, base });
    cubeRuns(fake, "orders.cost");
    const renamed = await runCommand("model.rename", COGS, {
      ...who,
      homeChoices,
      alerts,
      drafts,
    });
    expect(renamed).toMatchObject({
      ok: true,
      result: {
        also: [
          "the draft of the app sales",
          'maya@acme.com\'s alert "Costs rose"',
          "one person's Home",
        ],
      },
    });
    await expect(homeChoices.get("li@acme.com")).resolves.toEqual(["orders.count", "orders.cost"]);
    expect((await alerts.get("a1"))?.query).toEqual({
      measures: ["orders.cost", "orders.cogs_total"],
    });
    // The draft began from the published app, and still does, so it shows no change of its own.
    const sales = await read(repoDir, "apps/sales/app.yaml");
    expect((await drafts.get("sales")).draft?.base).toEqual({ text: sales, hash: hashOf(sales) });
  });

  it("changes nothing when Cube can't run it under the new name", async () => {
    const { repoDir, who } = await omar();
    fake.replies.push({ error: "Compile error" });
    const failed = await runCommand("model.rename", COGS, who);
    expect(text(failed)).toContain("Cube couldn't run orders.cost, so nothing was renamed.");
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
    await expect(read(repoDir, "apps/sales/app.yaml")).resolves.toBe(SALES);
  });

  it("is for the people who may change the model", async () => {
    const { repoDir, who } = await omar();
    const sam = { ...who, ...authorIn(fake, "sam@acme.com", repoDir) };
    const refused = await runCommand("model.rename", COGS, sam);
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("model.rename of a dimension or a segment", () => {
  it("renames the cube's date where the cube names it", async () => {
    const { repoDir, who } = await omar(BUILT);
    fake.members
      .get("everyone")
      ?.push({ name: "orders.placed_at", kind: "dimension", type: "time" });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{ "orders.placed_at": "2026-11-01" }],
    });
    const placed = { kind: "dimension", name: "orders.ordered_at", to: "placed_at" };
    const renamed = await runCommand("model.rename", placed, who);
    expect(renamed).toMatchObject({ ok: true, result: { name: "orders.placed_at" } });
    const orders = await ordersIn(repoDir);
    expect(orders).toContain("meta: { date: placed_at }");
    expect(orders).toContain("- name: placed_at\n        sql: ordered_at");
    expect(JSON.stringify(fake.queries)).toContain('"dimensions":["orders.placed_at"]');
  });

  it("renames a segment, which Cube runs with one of the cube's metrics", async () => {
    const { repoDir, who } = await omar(BUILT);
    fake.members.get("everyone")?.push({ name: "orders.large", kind: "segment" });
    cubeRuns(fake, "orders.count");
    const large = { kind: "segment", name: "orders.big", to: "large" };
    const renamed = await runCommand("model.rename", large, who);
    expect(renamed).toMatchObject({
      ok: true,
      result: { name: "orders.large", was: "orders.big" },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(BUILT.replace("- name: big", "- name: large"));
    expect(JSON.stringify(fake.queries)).toContain('"segments":["orders.large"]');
  });

  it("renames a segment in the datasets of the apps that ask for it", async () => {
    const { repoDir, who } = await omar(BUILT);
    const app = SALES.replace(
      "totals: { measures: [orders.count, orders.cogs] }",
      "totals: { measures: [orders.count, orders.cogs], segments: [orders.big] }",
    );
    await writeFile(join(repoDir, "apps", "sales", "app.yaml"), app);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--all", "--message=Use big"]);
    fake.members.get("everyone")?.push({ name: "orders.large", kind: "segment" });
    cubeRuns(fake, "orders.count");
    const large = { kind: "segment", name: "orders.big", to: "large" };
    await expect(runCommand("model.rename", large, who)).resolves.toMatchObject({
      ok: true,
      result: { files: ["model/cubes/orders.yml", "apps/sales/app.yaml"] },
    });
    await expect(read(repoDir, "apps/sales/app.yaml")).resolves.toBe(
      app.replace("segments: [orders.big]", "segments: [orders.large]"),
    );
  });

  it("renames granularity keys, derived SQL columns, and alert SQL", async () => {
    const { repoDir, who } = await omar(BUILT);
    const appWithDerived = `id: weekly
title: Weekly
access: { visibility: workspace }
datasets:
  by_week:
    measures: [orders.cogs]
    timeDimension: { dimension: orders.ordered_at, granularity: week }
  summary:
    source: derived
    sql: >-
      SELECT orders_ordered_at_week, sum(orders_cogs) AS total
      FROM by_week
      GROUP BY orders_ordered_at_week
layout:
  - id: tbl
    type: table
    at: { x: 0, y: 0, w: 12, h: 12 }
    dataset: summary
    labels: { orders.ordered_at.week: Week }
`;
    await mkdir(join(repoDir, "apps", "weekly"), { recursive: true });
    await writeFile(join(repoDir, "apps", "weekly", "app.yaml"), appWithDerived);
    await git(repoDir, ["add", "."]);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Add weekly app"]);

    const alerts = memoryAlerts();
    await alerts.create({
      ...ALERT,
      query: {
        measures: ["orders.cogs"],
        timeDimensions: [{ dimension: "orders.ordered_at", granularity: "week" }],
      },
      sql: "SELECT orders_ordered_at_week IS NOT NULL AND orders_cogs > 0 AS triggered FROM result",
    });

    fake.members
      .get("everyone")
      ?.push({ name: "orders.placed_at", kind: "dimension", type: "time" });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{ "orders.placed_at": "2026-11-01" }],
    });
    const placed = { kind: "dimension", name: "orders.ordered_at", to: "placed_at" };
    await expect(runCommand("model.rename", placed, { ...who, alerts })).resolves.toMatchObject({
      ok: true,
    });
    const after = await read(repoDir, "apps/weekly/app.yaml");
    expect(after).toContain("labels: { orders.placed_at.week: Week }");
    expect(after).toContain("SELECT orders_placed_at_week, sum(orders_cogs) AS total");
    expect(after).toContain("GROUP BY orders_placed_at_week");
    expect(after).not.toContain("ordered_at");
    expect((await alerts.get("a1"))?.sql).toBe(
      "SELECT orders_placed_at_week IS NOT NULL AND orders_cogs > 0 AS triggered FROM result",
    );
  });
});
