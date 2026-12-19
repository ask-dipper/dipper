// metric.list over the fixture client's apps, with a fake Cube for the definitions.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Value } from "typebox/value";
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { findPerson, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { MetricList } from "../metrics/result.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { clientRepo, contextIn, SALES } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const fake = fakeCube();
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
  fake.members.set("everyone", [
    {
      name: "sales.net_revenue",
      kind: "measure",
      title: "Sales Net revenue",
      shortTitle: "Net revenue",
      description: "Net sales plus shipping, before tax.",
      meta: {
        icon: "circle-dollar-sign",
        aliases: ["revenue", "total sales"],
        better: "higher",
        nuance: "Refunds count on the day they were processed.",
        agent_note: "Use net_sales when someone asks for sales without shipping.",
      },
    },
    {
      name: "sales.refunds",
      kind: "measure",
      title: "Sales Refunds",
      shortTitle: "Refunds",
      // Typos in the model: each is skipped, and the rest of the wording is kept.
      meta: { icon: "Not An Icon", aliases: "refunds", better: "smaller", nuance: 3 },
    },
    {
      name: "sales.sales_channel",
      kind: "dimension",
      title: "Sales Sales channel",
      shortTitle: "Sales channel",
      description: "The channel or app that created the order.",
      type: "string",
    },
    {
      name: "sales.happened_at",
      kind: "dimension",
      title: "Sales Sale date",
      shortTitle: "Sale date",
      type: "time",
    },
    {
      name: "budget.revenue_target",
      kind: "measure",
      title: "Budget Revenue target",
      shortTitle: "Revenue target",
      description: "The monthly revenue target by channel.",
      meta: { target_for: "sales.net_revenue", better: "higher" },
    },
    {
      name: "budget.sales_channel",
      kind: "dimension",
      title: "Budget Sales channel",
      shortTitle: "Sales channel",
      type: "string",
      meta: { nuance: "The budget has no marketplace rows." },
    },
  ]);
  fake.members.set("finance", [
    {
      name: "margins.cost_of_goods_sold",
      kind: "measure",
      title: "Margins Cost of goods sold",
      shortTitle: "Cost of goods sold",
      meta: { aliases: ["COGS"], better: "lower" },
    },
    {
      name: "margins.cogs_target",
      kind: "measure",
      title: "Margins COGS target",
      shortTitle: "COGS target",
      // A target for everyone's metric that only finance can query.
      meta: { target_for: "sales.refunds" },
    },
  ]);
});

function contextFor(person: Person): Context {
  return testContext({ person, cube: fake.cube, repoDir });
}

const contextAs = (email: string): Context => contextFor(findPerson(access, email));

async function listAs(context: Context): Promise<MetricList> {
  const envelope = await runCommand("metric.list", {}, context);
  if (!envelope.ok) {
    throw new Error(envelope.error.message);
  }
  return Value.Parse(MetricList, envelope.result);
}

const salesSplits = [
  {
    name: "sales.sales_channel",
    title: "Sales channel",
    description: "The channel or app that created the order.",
  },
  { name: "sales.happened_at", title: "Sale date" },
];
const monthlyReview = { id: "monthly-review", title: "Monthly business review" };
const productPerformance = { id: "products", title: "Product performance" };
const weeklySales = { id: "weekly-sales", title: "Weekly sales" };

describe("metric.list", () => {
  it("lists each metric the person's groups can query, with its wording", async () => {
    const { metrics } = await listAs(contextAs("sam@acme.com"));
    expect(metrics).toEqual([
      {
        name: "sales.net_revenue",
        icon: "circle-dollar-sign",
        title: "Net revenue",
        description: "Net sales plus shipping, before tax.",
        aliases: ["revenue", "total sales"],
        better: "higher",
        nuance: "Refunds count on the day they were processed.",
        targets: [
          {
            name: "budget.revenue_target",
            title: "Revenue target",
            description: "The monthly revenue target by channel.",
          },
        ],
        apps: [monthlyReview, productPerformance, weeklySales],
        splitBy: salesSplits,
      },
      // Wording with typos falls back: the default icon, and no aliases, better, or nuance.
      {
        name: "sales.refunds",
        icon: "chart-line",
        title: "Refunds",
        aliases: [],
        targets: [],
        apps: [monthlyReview, weeklySales],
        splitBy: salesSplits,
      },
      {
        name: "budget.revenue_target",
        icon: "chart-line",
        title: "Revenue target",
        description: "The monthly revenue target by channel.",
        aliases: [],
        better: "higher",
        targetFor: "sales.net_revenue",
        targets: [],
        apps: [],
        splitBy: [
          {
            name: "budget.sales_channel",
            title: "Sales channel",
            nuance: "The budget has no marketplace rows.",
          },
        ],
      },
    ]);
  });

  it("names the date a metric is counted by, when its cube's meta names a time dimension", async () => {
    fake.cubeMeta.set("sales", { date: "happened_at" });
    // A dimension that isn't a time is no date.
    fake.cubeMeta.set("budget", { date: "sales_channel" });
    try {
      const { metrics } = await listAs(contextAs("sam@acme.com"));
      expect(metrics.map(({ name, date }) => [name, date])).toEqual([
        ["sales.net_revenue", "sales.happened_at"],
        ["sales.refunds", "sales.happened_at"],
        ["budget.revenue_target", undefined],
      ]);
    } finally {
      fake.cubeMeta.clear();
    }
  });

  it("never returns the agent's note", async () => {
    const list = await listAs(contextAs("maya@acme.com"));
    expect(JSON.stringify(list)).not.toContain("agent_note");
    expect(JSON.stringify(list)).not.toContain("without shipping");
  });

  it("adds the metrics, targets, and apps only the person's other groups see", async () => {
    const { metrics } = await listAs(contextAs("maya@acme.com"));
    expect(metrics.map((metric) => metric.name)).toEqual([
      "sales.net_revenue",
      "sales.refunds",
      "budget.revenue_target",
      "margins.cost_of_goods_sold",
      "margins.cogs_target",
    ]);
    expect(metrics.find((metric) => metric.name === "sales.refunds")?.targets).toEqual([
      { name: "margins.cogs_target", title: "COGS target" },
    ]);
    expect(metrics.find((metric) => metric.name === "margins.cost_of_goods_sold")).toEqual({
      name: "margins.cost_of_goods_sold",
      icon: "chart-line",
      title: "Cost of goods sold",
      aliases: ["COGS"],
      better: "lower",
      targets: [],
      apps: [{ id: "margins", title: "Margins" }],
      splitBy: [],
    });
  });

  it("says who may edit wording and who may open a calculation", async () => {
    const sam = findPerson(access, "sam@acme.com");
    expect(await listAs(contextFor(sam))).toMatchObject({
      can: { editWording: false, openCalculation: false, addMetric: false },
    });
    // Maya is an admin with the editor role: an admin manages people, and doesn't build.
    expect(await listAs(contextAs("maya@acme.com"))).toMatchObject({
      can: { editWording: false, openCalculation: false, addMetric: false },
    });
    expect(await listAs(contextFor({ ...sam, role: "developer" }))).toMatchObject({
      can: { editWording: true, openCalculation: true, addMetric: true },
    });
  });
});

describe("metric.list and archived apps", () => {
  const appsUsing = async (app: string): Promise<string[]> => {
    fake.members.set("finance", [
      { name: "orders.count", kind: "measure", title: "Orders Count", shortTitle: "Orders" },
    ]);
    const repo = await clientRepo(false, app);
    const { metrics } = await listAs(contextIn(repo, "li@acme.com", fake.cube));
    return (metrics.find(({ name }) => name === "orders.count")?.apps ?? []).map(({ id }) => id);
  };

  it("names an app that uses the metric", async () => {
    expect(await appsUsing(SALES)).toEqual(["sales"]);
  });

  it("leaves out an archived app", async () => {
    const archived = `${SALES}archived: { by: li@acme.com, at: "2026-11-01T00:00:00.000Z" }\n`;
    expect(await appsUsing(archived)).toEqual([]);
  });
});

describe("metric.list and unlisted metrics", () => {
  it("hides unlisted metrics by default and includes them when include_unlisted is true", async () => {
    const before = fake.members.get("everyone") ?? [];
    fake.members.set("everyone", [
      ...before,
      {
        name: "sales.net_revenue_l4w",
        kind: "measure",
        title: "Sales Net revenue L4W",
        shortTitle: "Net revenue L4W",
        meta: { unlisted: true },
      },
    ]);
    try {
      const context = contextAs("sam@acme.com");
      const byDefault = await listAs(context);
      expect(byDefault.metrics.map((metric) => metric.name)).not.toContain("sales.net_revenue_l4w");
      const envelope = await runCommand("metric.list", { include_unlisted: true }, context);
      expect(envelope).toMatchObject({ ok: true });
      if (!envelope.ok) {
        return;
      }
      const parsed = Value.Parse(MetricList, envelope.result);
      expect(
        parsed.metrics.find((metric) => metric.name === "sales.net_revenue_l4w"),
      ).toMatchObject({
        name: "sales.net_revenue_l4w",
        unlisted: true,
      });
    } finally {
      fake.members.set("everyone", before);
    }
  });
});

describe("metric.list with multi-fact views", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it("filters splitBy per metric on a multi-fact view", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-metrics-view-"));
    tempDirs.push(dir);
    await mkdir(join(dir, "model/cubes"), { recursive: true });
    await mkdir(join(dir, "model/views"), { recursive: true });
    await writeFile(join(dir, "access.yaml"), access);
    await writeFile(
      join(dir, "model/cubes/calendar.yml"),
      "cubes:\n  - name: calendar\n    dimensions:\n      - { name: day, type: time }\n",
    );
    await writeFile(
      join(dir, "model/cubes/sales.yml"),
      "cubes:\n  - name: sales\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: net_revenue, type: sum }]\n",
    );
    await writeFile(
      join(dir, "model/cubes/paid_ads.yml"),
      "cubes:\n  - name: paid_ads\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: spend, type: sum }]\n    dimensions: [{ name: platform, type: string }]\n",
    );
    await writeFile(
      join(dir, "model/views/scorecard.yml"),
      `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes: [{ name: spend, alias: total_ad_spend }, platform]
      - join_path: calendar
        includes: [day]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`,
    );
    const before = fake.members.get("everyone") ?? [];
    fake.members.set("everyone", [
      { name: "scorecard.net_revenue", kind: "measure", shortTitle: "Net revenue" },
      { name: "scorecard.total_ad_spend", kind: "measure", shortTitle: "Ad spend" },
      { name: "scorecard.mer", kind: "measure", shortTitle: "MER" },
      { name: "scorecard.platform", kind: "dimension", shortTitle: "Platform", type: "string" },
      { name: "scorecard.day", kind: "dimension", shortTitle: "Date", type: "time" },
    ]);
    try {
      const { metrics } = await listAs({
        ...contextAs("sam@acme.com"),
        repoDir: dir,
      });
      expect(metrics.find((m) => m.name === "scorecard.net_revenue")?.splitBy).toEqual([
        { name: "scorecard.day", title: "Date" },
      ]);
      expect(metrics.find((m) => m.name === "scorecard.mer")?.splitBy).toEqual([
        { name: "scorecard.day", title: "Date" },
      ]);
      expect(metrics.find((m) => m.name === "scorecard.total_ad_spend")?.splitBy).toEqual([
        { name: "scorecard.platform", title: "Platform" },
        { name: "scorecard.day", title: "Date" },
      ]);
    } finally {
      fake.members.set("everyone", before);
    }
  });
});
