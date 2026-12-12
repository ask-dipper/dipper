// Direct tests for the unified Cube-model reference tracking and cross-store rewriting seam
// (packages/core/src/model-uses.ts).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { memoryAlerts } from "./alerts/store.ts";
import { memoryAppDrafts } from "./apps/drafts/draft.ts";
import { hashOf } from "./apps/drafts/replay.ts";
import { memoryHomeMetrics } from "./home/metrics.ts";
import { testContext } from "./test/context.ts";
import { readModel } from "./model/model.ts";
import { renameMemberInSql, renameMemberInText } from "./model/refs.ts";
import { filesNaming, refuseUsedJoin, renameInStores, usesOf, usesOfCube } from "./model-uses.ts";

const NOW = "2026-06-01T12:00:00.000Z";

const MODEL_YML = `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    joins:
      - name: customers
        sql: "{CUBE}.customer_id = {customers}.id"
        relationship: many_to_one
    measures:
      - name: count
        type: count
      - name: cogs
        sql: cogs
        type: sum
      - name: margin
        sql: "{count} - {CUBE.cogs}"
        type: number
    dimensions:
      - name: ordered_at
        sql: ordered_at
        type: time

  - name: customers
    sql_table: lake.marts.dim_customers
    measures:
      - name: total
        type: count
    dimensions:
      - name: tier
        sql: tier
        type: string
`;

const temps: string[] = [];

async function makeRepo() {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-uses-"));
  temps.push(repoDir);
  await mkdir(join(repoDir, "model/cubes"), { recursive: true });
  await writeFile(join(repoDir, "model/cubes/orders.yml"), MODEL_YML);

  const drafts = memoryAppDrafts();
  const alerts = memoryAlerts();
  const homeChoices = memoryHomeMetrics();
  const context = testContext({
    repoDir,
    cube: { apiUrl: "http://cube.invalid", secret: "test" },
    person: { email: "omar@acme.com", role: "developer", groups: [], admin: false, support: false },
    now: () => new Date(NOW),
    drafts,
    alerts,
    homeChoices,
  });
  return { repoDir, context, drafts, alerts, homeChoices };
}

function alertOf(name: string, measure: string, sql: string) {
  return {
    id: "a1",
    owner: "maya@acme.com",
    name,
    note: null,
    query: { measures: [measure] },
    sql,
    schedule: "0 9 * * *",
    channel: "email" as const,
    options: {},
    app: null,
    state: "active" as const,
    pausedReason: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
});

describe("model/uses", () => {
  it("orders references by path so the same rename plan compares equal after Cube checks it", async () => {
    const { repoDir } = await makeRepo();
    await mkdir(join(repoDir, "skills/weekly"), { recursive: true });
    await writeFile(join(repoDir, "skills/yearly.md"), "Read orders.cogs yearly.");
    await writeFile(join(repoDir, "skills/weekly/SKILL.md"), "Read orders.cogs weekly.");

    const files = await filesNaming(repoDir, (text) => text.includes("orders.cogs"));
    expect(files.map(({ file }) => file)).toEqual(["skills/weekly/SKILL.md", "skills/yearly.md"]);
  });

  it("finds member references across repo files, Cube model SQL, drafts, alerts, and Home", async () => {
    const { repoDir, context, drafts, alerts, homeChoices } = await makeRepo();
    await mkdir(join(repoDir, "apps/sales"), { recursive: true });
    await mkdir(join(repoDir, "hubs"), { recursive: true });
    await mkdir(join(repoDir, "skills/weekly"), { recursive: true });
    await writeFile(join(repoDir, "apps/sales/app.yaml"), "measures: [orders.cogs]\n");
    await writeFile(join(repoDir, "hubs/exec.yaml"), "filters:\n  - orders.cogs\n");
    await writeFile(join(repoDir, "skills/weekly/SKILL.md"), "Read orders.cogs each Monday.\n");
    await writeFile(join(repoDir, "terms.yml"), "cogs: see orders.cogs\n");

    const draftBase = [
      "id: draft-only",
      "title: Draft",
      "datasets:",
      "  base:",
      "    source: cube",
      "    query:",
      "      measures: [orders.cogs]",
      "  derived_kpi:",
      "    source: derived",
      "    sql: SELECT orders_cogs FROM base",
    ].join("\n");
    await drafts.update("draft-only", 0, {
      app: "draft-only",
      base: { text: draftBase, hash: hashOf(draftBase) },
      entries: [],
      createdAt: NOW,
      createdBy: "omar@acme.com",
      updatedAt: NOW,
    });
    await alerts.create(
      alertOf("COGS spike", "orders.cogs", "SELECT orders_cogs > 100 AS triggered FROM result"),
    );
    await homeChoices.set("maya@acme.com", ["orders.cogs"], NOW);
    await homeChoices.set("li@acme.com", ["orders.cogs"], NOW);

    const model = await readModel(repoDir);
    const found = await usesOf(context, model, "orders.cogs");

    expect(found).toEqual<unknown>(
      expect.arrayContaining([
        "the app sales",
        "the hub exec",
        "the skill weekly",
        "terms.yml",
        "orders.margin",
        "the draft of the app draft-only",
        'maya@acme.com\'s alert "COGS spike"',
        "the Home of 2 people",
      ]),
    );
  });

  it("finds cube references across repo files and stores via usesOfCube", async () => {
    const { repoDir, context, homeChoices } = await makeRepo();
    await mkdir(join(repoDir, "apps/retention"), { recursive: true });
    await writeFile(join(repoDir, "apps/retention/app.yaml"), "dimensions: [customers.tier]\n");
    await homeChoices.set("maya@acme.com", ["customers.total"], NOW);

    const model = await readModel(repoDir);
    const found = await usesOfCube(context, model, "customers");

    expect(found).toEqual<unknown>(
      expect.arrayContaining(["the app retention", "one person's Home"]),
    );
  });

  it("refuses removing a join when one query reads both sides, but allows separate queries", async () => {
    const { repoDir, context } = await makeRepo();
    await mkdir(join(repoDir, "apps/split"), { recursive: true });
    await writeFile(
      join(repoDir, "apps/split/app.yaml"),
      [
        "datasets:",
        "  a:",
        "    query: { measures: [orders.count] }",
        "  b:",
        "    query: { dimensions: [customers.tier] }",
      ].join("\n"),
    );

    const model = await readModel(repoDir);
    const completion: Promise<unknown> = refuseUsedJoin(context, model, "orders", "customers");
    expect(await completion).toBeUndefined();

    await writeFile(
      join(repoDir, "apps/split/app.yaml"),
      "datasets:\n  joined:\n    query: { measures: [orders.count], dimensions: [customers.tier] }\n",
    );
    expect(
      (await rejectionOf(refuseUsedJoin(context, model, "orders", "customers"))).message,
    ).toMatch(/the app split/);
  });

  it("rewrites app drafts (including base hash and derived SQL), alerts, and Home choices", async () => {
    const { context, drafts, alerts, homeChoices } = await makeRepo();
    const target = { cube: "orders", member: "cogs", granularities: [] };
    const beforeFile = [
      "id: sales",
      "title: Sales",
      "datasets:",
      "  base:",
      "    source: cube",
      "    query:",
      "      measures: [orders.cogs]",
      "  calc:",
      "    source: derived",
      "    sql: SELECT orders_cogs * 2 AS doubled FROM base",
    ].join("\n");
    const afterFile = renameMemberInText(beforeFile, target, "cost");

    await drafts.update("sales", 0, {
      app: "sales",
      base: { text: beforeFile, hash: hashOf(beforeFile) },
      entries: [],
      createdAt: NOW,
      createdBy: "omar@acme.com",
      updatedAt: NOW,
    });
    await alerts.create(
      alertOf("COGS alert", "orders.cogs", "SELECT orders_cogs > 50 AS triggered FROM result"),
    );
    await homeChoices.set("maya@acme.com", ["orders.cogs"], NOW);

    const changed = await renameInStores(context, {
      swap: (text) => renameMemberInText(text, target, "cost"),
      swapSql: (sql, sqlContext) => renameMemberInSql(sql, target, "cost", sqlContext),
      metrics: [["orders.cogs", "orders.cost"]],
      files: [{ file: "apps/sales/app.yaml", before: beforeFile, text: afterFile }],
    });

    expect(changed).toEqual([
      "the draft of the app sales",
      'maya@acme.com\'s alert "COGS alert"',
      "one person's Home",
    ]);

    const { draft } = await drafts.get("sales");
    expect(draft?.base.hash).toBe(hashOf(afterFile));
    expect(draft?.base.text).toContain("orders.cost");
    expect(draft?.base.text).toContain("orders_cost * 2");

    const [alert] = await alerts.list();
    expect(alert?.query).toEqual({ measures: ["orders.cost"] });
    expect(alert?.sql).toBe("SELECT orders_cost > 50 AS triggered FROM result");

    expect(await homeChoices.get("maya@acme.com")).toEqual(["orders.cost"]);
  });
});
