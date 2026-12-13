// How many rows a derived dataset's SQL reads from the datasets above it
// (concept/datasets.md#row-limits), which a fake Cube on this machine answers.
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { testContext } from "../test/context.ts";
import { datasetRunner, runDataset } from "./run.ts";
import type { App } from "@dipper/contracts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));

const APP: App = {
  id: "costs",
  title: "Costs",
  datasets: {
    costs: { measures: ["orders.cogs"], dimensions: ["orders.channel"] },
    counted: {
      source: "derived",
      sql: "SELECT count(*) AS n, sum(orders_cogs) AS cost FROM costs",
    },
    many: { source: "derived", sql: "SELECT range AS n FROM costs, range(2)" },
    recounted: { source: "derived", sql: "SELECT count(*) AS n FROM many" },
  },
  layout: [],
};

/** Cube's reply for costs: one row a channel, each costing 1. */
function costs(count: number): Record<string, unknown> {
  return {
    annotation: {
      measures: { "orders.cogs": { title: "Cost of goods", type: "number" } },
      dimensions: { "orders.channel": { title: "Channel", type: "string" } },
      timeDimensions: {},
    },
    data: Array.from({ length: count }, (_, index) => ({
      "orders.channel": `c${String(index)}`,
      "orders.cogs": "1",
    })),
  };
}

let fake: FakeCube;
beforeAll(async () => {
  fake = await startFakeCube();
  fake.members.set("everyone", [
    { name: "orders.cogs", kind: "measure", aggType: "sum" },
    { name: "orders.channel", kind: "dimension" },
  ]);
});
afterAll(() => {
  fake.close();
});
beforeEach(() => {
  fake.replies.length = 0;
  fake.queries.length = 0;
});

const context = () =>
  testContext({
    person: {
      email: "maya@acme.com",
      role: "editor",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    repoDir,
  });

const run = async (dataset: string) => runDataset(context(), { app: APP, dataset, inputs: {} });

describe("runDataset on a derived dataset with long upstreams", () => {
  it("reads every row of a Cube dataset with more rows than a page shows", async () => {
    // Costs as a page reads it, then again in full.
    fake.replies.push(costs(10_001), costs(10_001));
    const result = await run("counted");
    expect(fake.queries).toHaveLength(2);
    expect(result.current.rows).toEqual([{ n: 10_001, cost: 10_001 }]);
    expect(fake.queries.at(-1)).toMatchObject({ offset: 0, order: [["orders.channel", "asc"]] });
  });

  it("still gives a page the first 10,000 rows of that dataset", async () => {
    fake.replies.push(costs(10_001));
    const page = await run("costs");
    expect(page.current.rows).toHaveLength(10_000);
    expect(page.current.truncated).toBe(true);
  });

  it("shares the full read across two calculations while keeping the page capped", async () => {
    fake.replies.push(costs(10_001), costs(10_001));
    const read = datasetRunner(context(), { app: APP, inputs: {} });
    const [page, counted, many] = await Promise.all([read("costs"), read("counted"), read("many")]);
    expect(page.current.rows).toHaveLength(10_000);
    expect(counted.current.rows).toEqual([{ n: 10_001, cost: 10_001 }]);
    expect(many.current.truncated).toBe(true);
    expect(fake.queries).toHaveLength(2);
  });

  it("refuses a derived dataset above it that is missing rows", async () => {
    fake.replies.push(costs(6000));
    expect(await rejectionOf(run("recounted"))).toMatchObject({
      code: "invalid_input",
      message:
        "Dataset many has more than 10,000 rows, so recounted would be worked out from only some of them. Narrow many with a filter, or group it more coarsely.",
    });
  });
});
