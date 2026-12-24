// The order a dataset's rows come back in, with a fake Cube (concept/datasets.md).
import { beforeAll, describe, expect, it } from "bun:test";
import type { App, CubeDataset } from "@dipper/contracts";
import { clientRepo } from "../commands/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { runDataset, runSparkline, runSplit } from "./run.ts";

const cube = fakeCube((fake) => {
  fake.members.set("everyone", [
    { name: "ads.spend", kind: "measure" },
    { name: "ads.platform", kind: "dimension", type: "string" },
    { name: "ads.buyer_email", kind: "dimension", type: "string", meta: { pii: true } },
    { name: "ads.day", kind: "dimension", type: "time" },
    { name: "ads.live", kind: "segment" },
    { name: "ads.paid", kind: "segment" },
  ]);
  fake.replies.push({
    annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
    data: [],
  });
});
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

/** The order Cube is asked for when sam, who has no pii scope, opens the dataset. */
async function orderAsked(dataset: CubeDataset): Promise<unknown> {
  const app: App = { id: "ads", title: "Ads", datasets: { spend: dataset }, layout: [] };
  await runDataset(cube.as("sam@acme.com", repoDir), { app, dataset: "spend", inputs: {} });
  expect(cube.queries).toHaveLength(1);
  const [query] = cube.queries;
  return typeof query === "object" && query !== null && "order" in query ? query.order : undefined;
}

describe("rows that tie in a dataset's order", () => {
  it("are ordered by the dimensions the order leaves out", async () => {
    expect(
      await orderAsked({
        measures: ["ads.spend"],
        dimensions: ["ads.platform"],
        timeDimension: { dimension: "ads.day", granularity: "month" },
        order: [["ads.day", "desc"]],
      }),
    ).toEqual([
      ["ads.day", "desc"],
      ["ads.platform", "asc"],
    ]);
  });

  it("never sort by personal data the person can't see, which Dipper would refuse", async () => {
    expect(
      await orderAsked({
        measures: ["ads.spend"],
        dimensions: ["ads.buyer_email", "ads.platform"],
        order: [["ads.spend", "desc"]],
      }),
    ).toEqual([
      ["ads.spend", "desc"],
      ["ads.platform", "asc"],
    ]);
  });

  it("keep Cube's own order in a dataset with none, so a limit keeps the same rows", async () => {
    const dataset: CubeDataset = {
      measures: ["ads.spend"],
      dimensions: ["ads.platform"],
      limit: 5,
    };
    expect(await orderAsked(dataset)).toBeUndefined();
  });

  it("keep Cube's own order in a dataset whose order is empty", async () => {
    const dataset: CubeDataset = {
      measures: ["ads.spend"],
      dimensions: ["ads.platform"],
      order: [],
    };
    expect(await orderAsked(dataset)).toEqual([]);
  });
});

describe("a one-number dataset with a limit and an order", () => {
  const app: App = {
    id: "ads",
    title: "Ads",
    datasets: {
      spend: {
        measures: ["ads.spend"],
        timeDimension: {
          dimension: "ads.day",
          dateRange: { operator: "between", start: "2026-11-01", end: "2026-11-10" },
        },
        order: [["ads.spend", "asc"]],
        limit: 1,
      },
    },
    layout: [],
  };
  const request = { app, dataset: "spend", inputs: {} };

  it("draws every bucket of its sparkline, in date order", async () => {
    await runSparkline(cube.as("sam@acme.com", repoDir), request);
    const [query] = cube.queries;
    expect(query).toMatchObject({ timeDimensions: [{ granularity: "day" }] });
    expect(query).not.toHaveProperty("limit", 1);
    expect(query).not.toHaveProperty("order");
  });

  it("splits into every slice, largest first", async () => {
    await runSplit(cube.as("sam@acme.com", repoDir), request, "ads.platform");
    const [query] = cube.queries;
    expect(query).toMatchObject({ dimensions: ["ads.platform"] });
    expect(query).toHaveProperty("order.0", ["ads.spend", "desc"]);
    expect(query).not.toHaveProperty("limit", 1);
  });
});

describe("a table's totals", () => {
  it("cover the same segments, filters, dates, and slice as its rows", async () => {
    cube.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [],
    });
    const app: App = {
      id: "ads",
      title: "Ads",
      inputs: {
        who: {
          type: "select",
          options: ["ads.paid", "ads.organic"],
          multiple: true,
          segments: true,
        },
      },
      datasets: {
        spend: {
          measures: ["ads.spend"],
          dimensions: ["ads.platform"],
          segments: ["ads.live"],
          segmentInputs: ["$who"],
          timeDimension: {
            dimension: "ads.day",
            granularity: "day",
            dateRange: { operator: "between", start: "2026-11-01", end: "2026-11-10" },
          },
          filters: [{ member: "ads.platform", operator: "set" }],
          order: [["ads.spend", "desc"]],
          limit: 5,
        },
      },
      layout: [
        {
          id: "t",
          type: "table",
          dataset: "spend",
          totals: true,
          at: { x: 0, y: 0, w: 12, h: 16 },
        },
      ],
    };
    await runDataset(cube.as("sam@acme.com", repoDir), {
      app,
      dataset: "spend",
      inputs: { who: ["ads.paid"] },
      slice: [{ member: "ads.platform", value: "Meta" }],
    });
    const covered = {
      segments: ["ads.live", "ads.paid"],
      filters: [
        { member: "ads.platform", operator: "set" },
        { member: "ads.platform", operator: "equals", values: ["Meta"] },
      ],
    };
    expect(cube.queries).toHaveLength(2);
    const [rows, totals] = cube.queries;
    expect(rows).toMatchObject({ ...covered, dimensions: ["ads.platform"], limit: 5 });
    expect(totals).toMatchObject({
      ...covered,
      measures: ["ads.spend"],
      timeDimensions: [{ dimension: "ads.day", dateRange: ["2026-11-01", "2026-11-10"] }],
    });
    expect(totals).not.toHaveProperty("dimensions");
    expect(totals).not.toHaveProperty("order");
    expect(totals).not.toHaveProperty("limit", 5);
  });
});
