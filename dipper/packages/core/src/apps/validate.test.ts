import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { makeAcmeRepo } from "../../../../scripts/acme-repo.ts";
import type { Weekday } from "../dates/calendar.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { checkApp } from "./check.ts";
import { validateApps } from "./validate.ts";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";

const GROUPS = ["everyone", "pii", "warehouse", "finance", "marketing"];
let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

beforeEach(() => {
  fake.members.clear();
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.net_revenue", kind: "measure" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.ordered_at", kind: "dimension" },
    // The rest of the members the fixture apps use.
    { name: "orders.average_order_value", kind: "measure" },
    { name: "orders.sales_channel", kind: "dimension" },
    { name: "sales.net_revenue", kind: "measure" },
    { name: "sales.refunds", kind: "measure" },
    { name: "sales.sales_channel", kind: "dimension" },
    { name: "sales.happened_at", kind: "dimension" },
    { name: "sales.units", kind: "measure" },
    { name: "sales.refund_rate", kind: "measure" },
    { name: "sales.discount_rate", kind: "measure" },
    { name: "sales.product", kind: "dimension" },
  ]);
  fake.members.set("finance", [
    { name: "orders.cogs", kind: "measure" },
    { name: "margins.net_sales_with_cost", kind: "measure" },
    { name: "margins.cost_of_goods_sold", kind: "measure" },
    { name: "margins.happened_at", kind: "dimension" },
  ]);
});

/** A repo with one app, sales, whose file has the given dataset and access lines. */
async function repoWith(extra: string): Promise<string> {
  const repoDir = await tempFolder();
  await mkdir(join(repoDir, "apps", "sales"), { recursive: true });
  const app = `id: sales
title: Sales
${extra}
layout:
  - { id: t, type: table, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: main }
`;
  await writeFile(join(repoDir, "apps", "sales", "app.yaml"), app);
  return repoDir;
}

const SCOPES = ["pii", "warehouse"];

async function problemsOf(repoDir: string, weekStart: Weekday = "monday") {
  const reports = await validateApps({
    repoDir,
    cube: fake.cube,
    weekStart,
    groups: GROUPS,
    scopes: SCOPES,
  });
  return reports.map((report) => report.problems);
}

const CubeDoc = Type.Object({
  cubes: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String(),
        measures: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
        dimensions: Type.Optional(
          Type.Array(Type.Object({ name: Type.String(), type: Type.Optional(Type.String()) })),
        ),
        segments: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
      }),
    ),
  ),
});

async function fixtureEveryoneMembers(fixtureRepo: string) {
  const dir = join(fixtureRepo, "model", "cubes");
  const files = (await readdir(dir)).filter((file) => file.endsWith(".yml")).toSorted();
  const docs = await Promise.all(
    files.map(async (file) => Value.Parse(CubeDoc, parse(await readFile(join(dir, file), "utf8")))),
  );
  return docs.flatMap((doc) =>
    (doc.cubes ?? []).flatMap((cube) => [
      ...(cube.measures ?? []).map((m) => ({
        name: `${cube.name}.${m.name}`,
        kind: "measure" as const,
      })),
      ...(cube.dimensions ?? []).map((d) => ({
        name: `${cube.name}.${d.name}`,
        kind: "dimension" as const,
        ...(d.type === "time" ? { type: "time" } : {}),
      })),
      ...(cube.segments ?? []).map((s) => ({
        name: `${cube.name}.${s.name}`,
        kind: "segment" as const,
      })),
    ]),
  );
}

describe("validateApps", () => {
  it("passes the fixture apps", async () => {
    // Validate the same model Acme starts with, including generated geographic joins.
    const home = await tempFolder();
    const fixtureRepo = join(home, "repo");
    await makeAcmeRepo(fixtureRepo);
    fake.members.set("everyone", await fixtureEveryoneMembers(fixtureRepo));
    expect(
      await validateApps({
        repoDir: fixtureRepo,
        cube: fake.cube,
        weekStart: "monday",
        groups: GROUPS,
      }),
    ).toEqual([
      { file: "apps/component-lab/app.yaml", problems: [] },
      { file: "apps/customer-retention/app.yaml", problems: [] },
      { file: "apps/executive-overview/app.yaml", problems: [] },
      { file: "apps/inventory-health/app.yaml", problems: [] },
      { file: "apps/margins/app.yaml", problems: [] },
      { file: "apps/market-reach/app.yaml", problems: [] },
      { file: "apps/paid-acquisition/app.yaml", problems: [] },
      { file: "apps/products/app.yaml", problems: [] },
      { file: "apps/returns-exchanges/app.yaml", problems: [] },
      { file: "apps/storefront-funnel/app.yaml", problems: [] },
      { file: "apps/weekly-sales/app.yaml", problems: [] },
    ]);
  });

  it("names the mistake in an app with a custom component", () => {
    const source = "components/ring/index.tsx";
    const card = { id: "ring", type: "custom", at: { x: 0, y: 0, w: 4, h: 6 }, source };
    const app = { id: "sales", title: "Sales", icon: "nope", layout: [card] };
    expect(checkApp(app, "monday")).toMatchObject({
      problems: ["/icon must be equal to one of the allowed values"],
    });
  });

  it("reports members that aren't in the model", async () => {
    const repoDir = await repoWith(`datasets:
  main: { measures: [orders.count, orders.nope], order: [[orders.gone, desc]] }`);
    expect(await problemsOf(repoDir)).toEqual([
      ["orders.nope isn't in the Cube model.", "orders.gone isn't in the Cube model."],
    ]);
  });

  it("refuses an app shared more widely than its members allow", async () => {
    const marketing =
      await repoWith(`access: { visibility: restricted, groups: [finance, marketing] }
inputs:
  margin: { type: select, options: { dimension: orders.cogs } }
datasets:
  main: { measures: [orders.count], filters: [{ member: orders.cogs, operator: gt, values: [$margin] }] }`);
    expect(await problemsOf(marketing)).toEqual([
      ["The app is shared with marketing, which can't see orders.cogs."],
    ]);
  });

  it("lets an app be shared with a group when only a scope shows a member it uses", async () => {
    fake.members.set("warehouse", [{ name: "orders.raw_total", kind: "measure" }]);
    const scoped = await repoWith(`access: { visibility: restricted, groups: [marketing] }
datasets:
  main: { measures: [orders.count, orders.raw_total] }`);
    expect(await problemsOf(scoped)).toEqual([[]]);
    const both = await repoWith(`access: { visibility: restricted, groups: [marketing] }
datasets:
  main: { measures: [orders.cogs, orders.raw_total] }`);
    expect(await problemsOf(both)).toEqual([
      ["The app is shared with marketing, which can't see orders.cogs."],
    ]);
  });

  it("counts the members a derived dataset's upstreams read toward who may see the app", async () => {
    const derived = `datasets:
  costs: { measures: [orders.cogs], dimensions: [orders.channel] }
  main: { source: derived, sql: "SELECT orders_channel, orders_cogs * 2 AS doubled FROM costs" }`;
    const shared = await repoWith(
      `access: { visibility: restricted, groups: [finance, marketing] }\n${derived}`,
    );
    expect(await problemsOf(shared)).toEqual([
      ["The app is shared with marketing, which can't see orders.cogs."],
    ]);
    const finance = await repoWith(
      `access: { visibility: restricted, groups: [finance] }\n${derived}`,
    );
    expect(await problemsOf(finance)).toEqual([[]]);
  });

  it("reports a derived dataset that reads nothing declared above it", async () => {
    const repoDir = await repoWith(`datasets:
  main: { source: derived, sql: "SELECT 1 AS one" }`);
    expect(await problemsOf(repoDir)).toEqual([
      [
        "Dataset main is derived, so its SQL needs to read a dataset declared above it, by its name.",
      ],
    ]);
  });

  it("lets an app that names no groups use any member, since only its owner and admins see it", async () => {
    const unshared = await repoWith("datasets:\n  main: { measures: [orders.cogs] }");
    expect(await problemsOf(unshared)).toEqual([[]]);
  });

  it("needs the client's custom week for weekly buckets when weeks don't start on Monday", async () => {
    const repoDir = await repoWith(`datasets:
  main:
    measures: [orders.count]
    timeDimension: { dimension: orders.ordered_at, granularity: week }`);
    expect(await problemsOf(repoDir, "monday")).toEqual([[]]);
    expect(await problemsOf(repoDir, "sunday")).toEqual([
      [
        'Weeks start on sunday, so orders.ordered_at needs a custom week in the Cube model: granularities: [{ name: week_sunday, interval: 1 week, origin: "2024-01-07" }].',
      ],
    ]);
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension", granularities: ["week_sunday"] },
    ]);
    expect(await problemsOf(repoDir, "sunday")).toEqual([[]]);
  });

  it("needs a custom granularity in the model for buckets of 5, 10, 15, or 30 minutes", async () => {
    const repoDir = await repoWith(`datasets:
  hourly:
    measures: [orders.count]
    timeDimension: { dimension: orders.ordered_at, granularity: hour }
  main:
    measures: [orders.count]
    timeDimension: { dimension: orders.ordered_at, granularity: minute_15 }`);
    expect(await problemsOf(repoDir)).toEqual([
      [
        "orders.ordered_at has no minute_15 granularity in the Cube model. Add it to the dimension: granularities: [{ name: minute_15, interval: 15 minutes }].",
      ],
    ]);
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension", granularities: ["minute_15"] },
    ]);
    expect(await problemsOf(repoDir)).toEqual([[]]);
  });

  it("draws a chart saved with an older Dipper's events option, and takes it nowhere else", () => {
    const checked = (component: object) =>
      checkApp(
        {
          ...{ id: "sales", title: "Sales" },
          datasets: { main: { measures: ["orders.count"], dimensions: ["orders.channel"] } },
          layout: [{ id: "c", dataset: "main", at: { x: 0, y: 0, w: 12, h: 12 }, ...component }],
        },
        "monday",
      );
    const bar = checked({ type: "bar", y: ["orders.count"], events: false });
    expect(bar).toMatchObject({ ok: true });
    expect(JSON.stringify(bar)).not.toContain("events");
    expect(checked({ type: "table", events: false }).ok).toBe(false);
  });

  it("refuses a target read from a dataset or a column that isn't there", () => {
    const problems = (value: object) => {
      const checked = checkApp(
        {
          ...{ id: "sales", title: "Sales" },
          datasets: { main: { measures: ["orders.count"] } },
          layout: [
            {
              ...{ id: "c", type: "bar", dataset: "main", y: ["orders.count"] },
              at: { x: 0, y: 0, w: 12, h: 12 },
              reference_lines: [{ value, label: "Target" }],
            },
          ],
        },
        "monday",
      );
      return checked.ok ? [] : checked.problems;
    };
    expect(problems({ field: "orders.count" })).toEqual([]);
    expect(problems({ dataset: "goals", field: "goal" })).toEqual([
      "c reads the line Target from dataset goals, which the app doesn't declare.",
    ]);
    expect(problems({ field: "orders.goal" })).toEqual([
      "c reads the line Target from orders.goal, which dataset main doesn't have.",
    ]);
  });

  it("refuses a layer that draws nothing, sits on another axis, or reads what isn't there", () => {
    const problems = (layer: object, more: object = {}) => {
      const checked = checkApp(
        {
          ...{ id: "sales", title: "Sales" },
          datasets: {
            main: { measures: ["orders.count"], dimensions: ["orders.channel"] },
            split: {
              measures: ["orders.count"],
              dimensions: ["orders.channel", "orders.country"],
            },
          },
          layout: [
            {
              ...{ id: "c", type: "bar", dataset: "main", y: ["orders.count"] },
              at: { x: 0, y: 0, w: 12, h: 12 },
              layers: [{ label: "Forecast", ...layer }],
              ...more,
            },
          ],
        },
        "monday",
      );
      return checked.ok ? [] : checked.problems;
    };
    const line = { line: "orders.count" };
    expect(problems(line)).toEqual([]);
    expect(problems({})).toEqual([
      "c's layer Forecast draws nothing. Give it a line, a band, or markers.",
    ]);
    expect(problems(line, { horizontal: true })).toEqual([
      "c has horizontal, which draws no layers. Remove horizontal, or layers.",
    ]);
    expect(problems({ dataset: "forecast", ...line })).toEqual([
      "c reads the layer Forecast from dataset forecast, which the app doesn't declare.",
    ]);
    expect(problems({ band: { low: "orders.low", high: "orders.count" } })).toEqual([
      "c reads the layer Forecast from orders.low, which dataset main doesn't have.",
    ]);
    expect(problems({ dataset: "split", ...line })).toEqual([
      "c reads the layer Forecast from dataset split, which has several rows for each x. Group it by the chart's x alone.",
    ]);
  });

  it("reports an app's own problems and skips the Cube checks", async () => {
    const repoDir = await repoWith("datasets:\n  other: { measures: [orders.nope] }");
    const [problems] = await problemsOf(repoDir);
    expect(problems).toHaveLength(1);
    expect(problems?.[0]).toMatch(/main/);
  });

  it("refuses app datasets that group, filter, or sort a multi-fact view metric by an incompatible one-fact field", async () => {
    fake.members.set("everyone", [
      { name: "scorecard.net_revenue", kind: "measure" },
      { name: "scorecard.total_ad_spend", kind: "measure" },
      { name: "scorecard.mer", kind: "measure" },
      { name: "scorecard.platform", kind: "dimension" },
      { name: "scorecard.report_date", kind: "dimension" },
      { name: "scorecard.day", kind: "dimension" },
    ]);
    const writeModel = async (repoDir: string) => {
      await mkdir(join(repoDir, "model/cubes"), { recursive: true });
      await mkdir(join(repoDir, "model/views"), { recursive: true });
      await writeFile(
        join(repoDir, "model/cubes/calendar.yml"),
        "cubes:\n  - name: calendar\n    dimensions:\n      - { name: day, type: time }\n",
      );
      await writeFile(
        join(repoDir, "model/cubes/sales.yml"),
        "cubes:\n  - name: sales\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: net_revenue, type: sum }]\n",
      );
      await writeFile(
        join(repoDir, "model/cubes/paid_ads.yml"),
        "cubes:\n  - name: paid_ads\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: spend, type: sum }]\n    dimensions:\n      - { name: platform, type: string }\n      - { name: report_date, type: time }\n",
      );
      await writeFile(
        join(repoDir, "model/views/scorecard.yml"),
        `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes: [{ name: spend, alias: total_ad_spend }, platform, report_date]
      - join_path: calendar
        includes: [day]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`,
      );
    };

    const badGroup = await repoWith(`datasets:
  main:
    measures: [scorecard.mer]
    dimensions: [scorecard.platform]`);
    await writeModel(badGroup);
    const [groupProblems] = await problemsOf(badGroup);
    expect(groupProblems?.[0]).toContain("Dataset main:");
    expect(groupProblems?.[0]).toContain("scorecard.platform");
    expect(groupProblems?.[0]).toContain("scorecard.mer");

    const badTime = await repoWith(`datasets:
  main:
    measures: [scorecard.net_revenue]
    timeDimension: { dimension: scorecard.report_date, granularity: day }`);
    await writeModel(badTime);
    const [timeProblems] = await problemsOf(badTime);
    expect(timeProblems?.[0]).toContain("scorecard.report_date");
    expect(timeProblems?.[0]).toContain("scorecard.net_revenue");

    const badFilter = await repoWith(`datasets:
  main:
    measures: [scorecard.net_revenue]
    filters: [{ member: scorecard.platform, operator: equals, values: [Meta] }]`);
    await writeModel(badFilter);
    const [filterProblems] = await problemsOf(badFilter);
    expect(filterProblems?.[0]).toContain("scorecard.platform");

    const badOrder = await repoWith(`datasets:
  main:
    measures: [scorecard.net_revenue]
    order: [[scorecard.platform, desc]]`);
    await writeModel(badOrder);
    const [orderProblems] = await problemsOf(badOrder);
    expect(orderProblems?.[0]).toContain("scorecard.platform");

    const goodSameFact = await repoWith(`datasets:
  main:
    measures: [scorecard.total_ad_spend]
    dimensions: [scorecard.platform]`);
    await writeModel(goodSameFact);
    expect(await problemsOf(goodSameFact)).toEqual([[]]);

    const goodShared = await repoWith(`datasets:
  main:
    measures: [scorecard.mer]
    timeDimension: { dimension: scorecard.day, granularity: day }`);
    await writeModel(goodShared);
    expect(await problemsOf(goodShared)).toEqual([[]]);
  });

  it("checks every optional segment for access and kind, even when not selected", async () => {
    fake.members.get("finance")?.push({ name: "orders.wholesale", kind: "segment" });
    const repo = await repoWith(`access: { visibility: restricted, groups: [marketing] }
inputs:
  buyers: { type: select, multiple: true, segments: true, options: [orders.wholesale, orders.count] }
datasets:
  main: { measures: [orders.count], segmentInputs: [$buyers] }`);
    const [problems] = await problemsOf(repo);
    expect(problems).toContain(
      "The app is shared with marketing, which can't see orders.wholesale.",
    );
    expect(problems).toContain(
      "Input buyers lists orders.count in segments, and it isn't a segment.",
    );
  });

  it("checks a dataset's segments like its other members: in the model, and seen by every group it is shared with", async () => {
    fake.members.get("everyone")?.push({ name: "orders.returning_customers", kind: "segment" });
    fake.members.get("finance")?.push({ name: "orders.wholesale", kind: "segment" });
    const fine = await repoWith(`access: { visibility: restricted, groups: [marketing] }
datasets:
  main: { measures: [orders.count], segments: [orders.returning_customers] }`);
    expect(await problemsOf(fine)).toEqual([[]]);
    const missing = await repoWith(`datasets:
  main: { measures: [orders.count], segments: [orders.nope] }`);
    expect(await problemsOf(missing)).toEqual([["orders.nope isn't in the Cube model."]]);
    const hidden = await repoWith(`access: { visibility: restricted, groups: [marketing] }
datasets:
  main: { measures: [orders.count], segments: [orders.wholesale] }`);
    expect(await problemsOf(hidden)).toEqual([
      ["The app is shared with marketing, which can't see orders.wholesale."],
    ]);
    const notSegment = await repoWith(`datasets:
  main: { measures: [orders.count], segments: [orders.count] }`);
    expect(await problemsOf(notSegment)).toEqual([
      ["Dataset main lists orders.count in segments, and it isn't a segment."],
    ]);
  });

  it("refuses a segment of a cube the dataset's metrics can't join", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.big", kind: "segment" },
      { name: "products.count", kind: "measure" },
      { name: "products.ecommerce", kind: "segment" },
    ]);
    const writeModel = async (repoDir: string) => {
      await mkdir(join(repoDir, "model/cubes"), { recursive: true });
      await writeFile(
        join(repoDir, "model/cubes/orders.yml"),
        'cubes:\n  - name: orders\n    measures: [{ name: count, type: count }]\n    segments: [{ name: big, sql: "1 = 1" }]\n',
      );
      await writeFile(
        join(repoDir, "model/cubes/products.yml"),
        'cubes:\n  - name: products\n    measures: [{ name: count, type: count }]\n    segments: [{ name: ecommerce, sql: "1 = 1" }]\n',
      );
    };
    const unjoined = await repoWith(`datasets:
  main: { measures: [orders.count], segments: [products.ecommerce] }`);
    await writeModel(unjoined);
    const [problems] = await problemsOf(unjoined);
    expect(problems).toHaveLength(1);
    expect(problems?.[0]).toContain("Dataset main:");
    expect(problems?.[0]).toContain("Can't filter orders.count by products.ecommerce");
    const own = await repoWith(`datasets:
  main: { measures: [orders.count], segments: [orders.big] }`);
    await writeModel(own);
    expect(await problemsOf(own)).toEqual([[]]);
  });
});
