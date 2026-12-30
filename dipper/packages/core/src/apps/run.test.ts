// The order a dataset's rows come back in, with a fake Cube (concept/datasets.md).
import { beforeAll, describe, expect, it } from "bun:test";
import type { App, CubeDataset } from "@dipper/contracts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { runDataset } from "./run.ts";

const cube = fakeCube((fake) => {
  fake.members.set("everyone", [
    { name: "ads.spend", kind: "measure" },
    { name: "ads.platform", kind: "dimension", type: "string" },
    { name: "ads.buyer_email", kind: "dimension", type: "string", meta: { pii: true } },
    { name: "ads.day", kind: "dimension", type: "time" },
    { name: "ads.last_buyer", kind: "measure", meta: { pii: true } },
    { name: "ads.buyer_birthday", kind: "dimension", type: "time", meta: { pii: true } },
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

describe("a dataset with no order never comes back in the order of data the person can't see", () => {
  it.each<[string, CubeDataset, unknown]>([
    [
      "a hidden first dimension",
      { dimensions: ["ads.buyer_email", "ads.platform"] },
      [["ads.platform", "asc"]],
    ],
    [
      "a hidden first measure",
      { measures: ["ads.last_buyer", "ads.spend"], dimensions: ["ads.platform"] },
      [["ads.platform", "asc"]],
    ],
    [
      "a hidden date",
      {
        measures: ["ads.spend"],
        dimensions: ["ads.platform"],
        timeDimension: { dimension: "ads.buyer_birthday", granularity: "month" },
      },
      [["ads.platform", "asc"]],
    ],
    ["nothing visible to group by", { dimensions: ["ads.buyer_email"] }, []],
    [
      "a hidden dimension beside a visible first measure, whose top rows a limit keeps",
      { measures: ["ads.spend"], dimensions: ["ads.buyer_email"], limit: 5 },
      undefined,
    ],
  ])("with %s", async (_name, dataset, order) => {
    expect(await orderAsked(dataset)).toEqual(order);
  });
});
