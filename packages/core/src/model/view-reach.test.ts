import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { cubesIn, type ModelCube } from "./model.ts";
import { shortName, splitsOnly } from "../cube/view-reach.ts";
import { buildModelReach, readModelReach } from "./view-reach.ts";

const CALENDAR = `cubes:
  - name: calendar
    dimensions:
      - { name: date_key, type: time, primary_key: true, public: false }
      - { name: day, type: time }
      - { name: day_of_week, type: string }
`;

const SALES = `cubes:
  - name: sales
    joins:
      - { name: calendar, relationship: many_to_one }
      - { name: products, relationship: many_to_one }
    measures:
      - { name: net_revenue, type: sum }
    dimensions:
      - { name: sales_channel, type: string }
`;

const PAID_ADS = `cubes:
  - name: paid_ads
    joins:
      - { name: calendar, relationship: many_to_one }
      - { name: campaigns, relationship: many_to_one }
    measures:
      - { name: spend, type: sum }
    dimensions:
      - { name: platform, type: string }
`;

const PRODUCTS = `cubes:
  - name: products
    joins:
      - { name: suppliers, relationship: many_to_one }
    dimensions:
      - { name: category, type: string }
`;

const SUPPLIERS = `cubes:
  - name: suppliers
    dimensions:
      - { name: region, type: string }
`;

const CAMPAIGNS = `cubes:
  - name: campaigns
    dimensions:
      - { name: objective, type: string }
`;

const SCORECARD_VIEW = `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes:
          - { name: spend, alias: total_ad_spend }
          - platform
      - join_path: calendar
        includes: [day, day_of_week]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
      - name: mer_pct
        type: number
        multi_stage: true
        sql: "{CUBE.mer} * 100"
`;

const cubesFrom = (...texts: string[]): ModelCube[] =>
  texts.flatMap((text) => cubesIn("test.yml", text).map(({ cube }) => cube));

const sorted = (values: Iterable<string> | undefined): string[] =>
  [...(values ?? [])].toSorted((a, b) => a.localeCompare(b));

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("buildModelReach", () => {
  it("computes transitive cube reachability and shared dimension cubes", () => {
    const reach = buildModelReach(cubesFrom(CALENDAR, SALES, PAID_ADS, PRODUCTS, SUPPLIERS), []);
    expect(reach.canReach("sales", "calendar")).toBe(true);
    expect(reach.canReach("sales", "suppliers")).toBe(true);
    expect(reach.canReach("sales", "paid_ads")).toBe(false);
    expect(reach.sharedDimensionCubes(["sales", "paid_ads"])).toEqual(["calendar"]);
  });

  it("tracks multi-fact measure origins and derived measures", () => {
    const reach = buildModelReach(cubesFrom(CALENDAR, SALES, PAID_ADS), [{ text: SCORECARD_VIEW }]);
    const view = reach.views.get("scorecard");
    if (view === undefined) {
      throw new Error("Expected scorecard view");
    }
    expect(view.isMultiFact).toBe(true);
    expect(sorted(view.facts)).toEqual(["paid_ads", "sales"]);
    expect(sorted(view.measureFacts("net_revenue"))).toEqual(["sales"]);
    expect(sorted(view.measureFacts("total_ad_spend"))).toEqual(["paid_ads"]);
    expect(sorted(view.measureFacts("mer"))).toEqual(["paid_ads", "sales"]);
    expect(sorted(view.measureFacts("mer_pct"))).toEqual(["paid_ads", "sales"]);
  });

  it("identifies one-fact vs shared dimensions across multi-fact measures", () => {
    const reach = buildModelReach(cubesFrom(CALENDAR, SALES, PAID_ADS), [{ text: SCORECARD_VIEW }]);
    const view = reach.views.get("scorecard");
    if (view === undefined) {
      throw new Error("Expected scorecard view");
    }
    expect(view.dimensionSource("platform")).toBe("paid_ads");
    expect(view.dimensionSource("day")).toBe("calendar");
    expect(view.canSplit("total_ad_spend", "platform")).toBe(true);
    expect(view.canSplit("net_revenue", "platform")).toBe(false);
    expect(view.canSplit("mer", "platform")).toBe(false);
    expect(view.canSplit("mer_pct", "platform")).toBe(false);
    expect(view.canSplit("net_revenue", "day")).toBe(true);
    expect(view.canSplit("mer", "day")).toBe(true);
    expect(view.sharedDimensions()).toEqual(["day", "day_of_week"]);
  });

  it("handles hand-written views with includes '*', excludes, prefix, alias, and dotted paths", () => {
    const handWritten = `views:
  - name: ad_overview
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes: "*"
        excludes: [platform]
      - join_path: paid_ads.campaigns
        prefix: true
        alias: camp
        includes: "*"
      - join_path: calendar
        includes: [day]
    measures:
      - name: blended_ratio
        sql: "{sales.net_revenue} / NULLIF({spend}, 0)"
`;
    const reach = buildModelReach(cubesFrom(CALENDAR, SALES, PAID_ADS, CAMPAIGNS), [
      { text: handWritten },
    ]);
    const view = reach.views.get("ad_overview");
    expect(view?.isMultiFact).toBe(true);
    expect(view?.dimensionSource("platform")).toBeUndefined();
    expect(view?.dimensionSource("camp_objective")).toBe("campaigns");
    expect(view?.canSplit("spend", "camp_objective")).toBe(true);
    expect(view?.canSplit("net_revenue", "camp_objective")).toBe(false);
    expect(view?.canSplit("blended_ratio", "camp_objective")).toBe(false);
    expect(view?.canSplit("blended_ratio", "day")).toBe(true);
    expect(view?.sharedDimensions()).toEqual(["day"]);
  });

  it("follows inverse one_to_many and one_to_one joins", () => {
    const dimDays = `cubes:
  - name: days
    joins:
      - { name: orders, relationship: one_to_many }
      - { name: visits, relationship: hasMany }
    dimensions:
      - { name: day, type: time }
`;
    const orders = `cubes:
  - name: orders
    joins:
      - { name: shipping, relationship: one_to_one }
    measures:
      - { name: count, type: count }
`;
    const visits = `cubes:
  - name: visits
    measures:
      - { name: count, type: count }
`;
    const shipping = `cubes:
  - name: shipping
    dimensions:
      - { name: carrier, type: string }
`;
    const reach = buildModelReach(cubesFrom(dimDays, orders, visits, shipping), []);
    expect(reach.canReach("orders", "days")).toBe(true);
    expect(reach.canReach("visits", "days")).toBe(true);
    expect(reach.canReach("orders", "shipping")).toBe(true);
    expect(reach.canReach("visits", "shipping")).toBe(false);
    expect(reach.sharedDimensionCubes(["orders", "visits"])).toEqual(["days"]);
  });

  it("handles cyclic derived measures and unknown members without throwing or false-positiving", () => {
    const cyclic = `views:
  - name: cyclic
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: calendar
        includes: [day]
    measures:
      - name: a
        sql: "{CUBE.b} + 1"
      - name: b
        sql: "{CUBE.a} + 1"
`;
    const reach = buildModelReach(cubesFrom(CALENDAR, SALES), [{ text: cyclic }]);
    const view = reach.views.get("cyclic");
    expect([...(view?.measureFacts("a") ?? [])]).toEqual([]);
    expect(view?.canSplit("unknown_measure", "day")).toBe(true);
    expect(view?.canSplit("net_revenue", "unknown_dim")).toBe(true);
  });
});

describe("splitsOnly", () => {
  const reach = buildModelReach(cubesFrom(CALENDAR, SALES, PAID_ADS), [{ text: SCORECARD_VIEW }]);
  const view = reach.views.get("scorecard");
  const measures = ["scorecard.total_ad_spend", "scorecard.net_revenue", "scorecard.mer"];

  it("names the measures a one-fact dimension splits, by their full names", () => {
    expect(splitsOnly(view, measures, "scorecard.platform")).toEqual(["scorecard.total_ad_spend"]);
  });

  it("says nothing for a dimension that splits every measure", () => {
    expect(splitsOnly(view, measures, "scorecard.day")).toBeUndefined();
  });

  it("says nothing without measures or without a view", () => {
    expect(splitsOnly(view, [], "scorecard.platform")).toBeUndefined();
    expect(splitsOnly(undefined, measures, "scorecard.platform")).toBeUndefined();
  });
});

describe("shortName", () => {
  it("drops the cube or view before the first dot, and keeps a name with none", () => {
    expect(shortName("orders.count")).toBe("count");
    expect(shortName("orders.created_at.day")).toBe("created_at.day");
    expect(shortName("count")).toBe("count");
  });
});

describe("readModelReach", () => {
  it("reads views from both model/views and model/cubes, skipping invalid files", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-view-reach-"));
    tempDirs.push(repoDir);
    await mkdir(join(repoDir, "model/cubes"), { recursive: true });
    await mkdir(join(repoDir, "model/views"), { recursive: true });
    await writeFile(join(repoDir, "model/cubes/calendar.yml"), CALENDAR);
    await writeFile(join(repoDir, "model/cubes/sales.yml"), SALES);
    await writeFile(join(repoDir, "model/cubes/paid_ads.yml"), `${PAID_ADS}${SCORECARD_VIEW}`);
    await writeFile(
      join(repoDir, "model/views/second.yml"),
      `views:
  - name: second
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes: [spend]
      - join_path: calendar
        includes: [day]
`,
    );
    await writeFile(join(repoDir, "model/views/broken.yml"), "views: [\n");

    const reach = await readModelReach(repoDir);
    expect(reach.views.has("scorecard")).toBe(true);
    expect(reach.views.has("second")).toBe(true);
    expect(reach.views.get("scorecard")?.canSplit("net_revenue", "platform")).toBe(false);
    expect(reach.views.get("second")?.sharedDimensions()).toEqual(["day"]);
  });

  it("returns empty cubes when a cube file is invalid rather than crashing", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-view-reach-broken-"));
    tempDirs.push(repoDir);
    await mkdir(join(repoDir, "model/cubes"), { recursive: true });
    await writeFile(join(repoDir, "model/cubes/broken.yml"), "cubes: [\n");

    const reach = await readModelReach(repoDir);
    expect(reach.cubes.size).toBe(0);
    expect(reach.views.size).toBe(0);
  });
});
