// Which metrics share a title, and Acme's own model, where none may (concept/metrics.md#metrics).
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { definitionsOf } from "../cube/definitions.ts";
import { wordingOf } from "../cube/wording.ts";
import { cubesIn, readModel, type ModelCube } from "../model/model.ts";
import { buildModelReach } from "../model/view-reach.ts";
import { metricsOf, withSharedTitles } from "./list.ts";
import { phraseOf } from "../model/match-names.ts";
import type { Metric } from "./result.ts";

const metric = (name: string, title: string, more: Partial<Metric> = {}): Metric => ({
  name,
  title,
  icon: "chart-line",
  aliases: [],
  targets: [],
  apps: [],
  splitBy: [],
  ...more,
});

describe("withSharedTitles", () => {
  it("reads each listed title once and leaves hidden titles alone", () => {
    const reads: string[] = [];
    const metrics = ["Customers", "Sales", "Orders"].map((title) => ({
      ...metric(title.toLowerCase(), title, title === "Sales" ? { unlisted: true } : {}),
      get title() {
        reads.push(title);
        return title;
      },
    }));
    const listed = withSharedTitles(metrics);
    expect(reads).toEqual(["Customers", "Orders"]);
    expect(listed[0]).toBe(metrics[0]);
  });

  it("names the other listed metrics with a metric's title, whatever its case", () => {
    const [sales, blended, orders] = withSharedTitles([
      metric("sales.net_revenue", "Net revenue"),
      metric("blended.net_revenue", "Net Revenue"),
      metric("orders.count", "Orders"),
    ]);
    expect(sales?.sharesTitleWith).toEqual(["blended.net_revenue"]);
    expect(blended?.sharesTitleWith).toEqual(["sales.net_revenue"]);
    expect(orders).not.toHaveProperty("sharesTitleWith");
  });

  it("never counts an unlisted metric, such as a copy in a summary cube", () => {
    const shared = withSharedTitles([
      metric("sales.net_revenue", "Net revenue"),
      metric("blended.net_revenue", "Net revenue", {
        unlisted: true,
        copyOf: "sales.net_revenue",
      }),
    ]);
    expect(shared.some((each) => "sharesTitleWith" in each)).toBe(false);
  });
});

describe("definitionsOf", () => {
  const measure = (name: string, meta?: unknown) => ({ name, title: name, type: "number", meta });
  const meta = {
    cubes: [
      { name: "sales", measures: [measure("sales.net_revenue")], dimensions: [] },
      {
        name: "blended",
        measures: [
          measure("blended.net_revenue", { unlisted: true, copy_of: "sales.net_revenue" }),
        ],
        dimensions: [],
      },
    ],
  };

  it("names a metric's unlisted copies on it, and the metric a copy holds", () => {
    expect(definitionsOf(meta)).toMatchObject([
      { name: "sales.net_revenue", copies: ["blended.net_revenue"] },
    ]);
    expect(definitionsOf(meta, { includeUnlisted: true })[1]).toMatchObject({
      name: "blended.net_revenue",
      copyOf: "sales.net_revenue",
    });
  });

  it("leaves out an unlisted dimension unless asked for it", () => {
    const withDimensions = {
      cubes: [
        {
          name: "orders",
          measures: [],
          dimensions: [measure("orders.channel"), measure("orders.raw_status", { unlisted: true })],
        },
      ],
    };
    expect(definitionsOf(withDimensions).map(({ name }) => name)).toEqual(["orders.channel"]);
    expect(definitionsOf(withDimensions, { includeUnlisted: true })[1]).toMatchObject({
      name: "orders.raw_status",
      kind: "dimension",
      unlisted: true,
    });
  });
});

describe("metricsOf", () => {
  it("offers no unlisted dimension to split a metric by, and keeps an unlisted date", () => {
    const member = (name: string, type: string, meta?: unknown) => ({
      name,
      title: name,
      type,
      meta,
    });
    const [count] = metricsOf(
      {
        cubes: [
          {
            name: "orders",
            measures: [member("orders.count", "count")],
            dimensions: [
              member("orders.channel", "string"),
              member("orders.raw_status", "string", { unlisted: true }),
              member("orders.ordered_at", "time", { unlisted: true }),
            ],
            meta: { date: "ordered_at" },
          },
        ],
      },
      [],
    );
    expect(count?.splitBy.map(({ name }) => name)).toEqual(["orders.channel"]);
    expect(count?.date).toBe("orders.ordered_at");
  });
});

describe("Acme's model", () => {
  const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));

  it("gives each listed metric a title no other has, and each copy a metric to copy", async () => {
    const model = await readModel(repoDir);
    const measures = model.flatMap(({ cube }) =>
      // Cube offers nobody a member that isn't public.
      (cube.measures ?? [])
        .filter((measure) => measure.public !== false)
        .map((measure) => ({
          name: `${cube.name}.${measure.name}`,
          title: phraseOf(measure.title ?? measure.name),
          ...wordingOf(measure.meta),
        })),
    );
    const listed = measures.filter((measure) => measure.unlisted !== true);
    const shared = [...Map.groupBy(listed, ({ title }) => title).values()]
      .filter((group) => group.length > 1)
      .map((group) => group.map(({ name }) => name));
    expect(shared).toEqual([]);
    const names = new Set(measures.map(({ name }) => name));
    const copies = measures.flatMap(({ copyOf }) => (copyOf === undefined ? [] : [copyOf]));
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.filter((copyOf) => !names.has(copyOf))).toEqual([]);
  });
});

describe("metricsOf with multi-fact views", () => {
  const cubesFrom = (...texts: string[]): ModelCube[] =>
    texts.flatMap((text) => cubesIn("test.yml", text).map(({ cube }) => cube));

  const reach = buildModelReach(
    cubesFrom(
      `cubes:
  - name: calendar
    dimensions: [{ name: day, type: time }]
`,
      `cubes:
  - name: sales
    joins: [{ name: calendar, relationship: many_to_one }]
    measures: [{ name: net_revenue, type: sum }]
`,
      `cubes:
  - name: paid_ads
    joins: [{ name: calendar, relationship: many_to_one }]
    measures: [{ name: spend, type: sum }]
    dimensions:
      - { name: platform, type: string }
      - { name: report_date, type: time }
`,
    ),
    [
      {
        text: `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes:
          - { name: spend, alias: total_ad_spend }
          - platform
          - report_date
      - join_path: calendar
        includes: [day]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`,
      },
    ],
  );

  it("omits one-fact dimensions from incompatible metrics' splitBy and date", () => {
    const meta = {
      cubes: [
        {
          name: "scorecard",
          meta: { date: "report_date" },
          measures: [
            { name: "scorecard.net_revenue", title: "Scorecard Net revenue" },
            { name: "scorecard.total_ad_spend", title: "Scorecard Ad spend" },
            { name: "scorecard.mer", title: "Scorecard MER" },
          ],
          dimensions: [
            { name: "scorecard.platform", title: "Scorecard Platform", type: "string" },
            { name: "scorecard.report_date", title: "Scorecard Report date", type: "time" },
            { name: "scorecard.day", title: "Scorecard Date", type: "time" },
          ],
        },
      ],
    };
    const listed = metricsOf(meta, [], reach);
    const splits = (name: string) =>
      listed.find((each) => each.name === name)?.splitBy.map((dim) => dim.name);
    const date = (name: string) => listed.find((each) => each.name === name)?.date;

    expect(splits("scorecard.net_revenue")).toEqual(["scorecard.day"]);
    expect(splits("scorecard.mer")).toEqual(["scorecard.day"]);
    expect(splits("scorecard.total_ad_spend")).toEqual([
      "scorecard.platform",
      "scorecard.report_date",
      "scorecard.day",
    ]);
    expect(date("scorecard.net_revenue")).toBeUndefined();
    expect(date("scorecard.mer")).toBeUndefined();
    expect(date("scorecard.total_ad_spend")).toBe("scorecard.report_date");
  });
});
