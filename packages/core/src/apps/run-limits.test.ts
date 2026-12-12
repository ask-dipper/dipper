import { afterAll, beforeAll, beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runDataset } from "./run.ts";
import type { App } from "@dipper/contracts";

const app: App = {
  id: "sales",
  title: "Sales",
  layout: [],
  inputs: { range: { type: "date_range" } },
  datasets: {
    daily: {
      dimensions: ["orders.channel"],
      measures: ["orders.count"],
      timeDimension: { dimension: "orders.created_at", granularity: "day", dateRange: "$range" },
      compare: true,
    },
  },
};
const range = {
  operator: "between",
  start: "2026-01-01",
  end: "2026-04-10",
  compare: "previous_period",
};
let fake: FakeCube;
beforeAll(async () => {
  fake = await startFakeCube();
});
afterAll(() => {
  fake.close();
});
beforeEach(() => {
  fake.replies.length = 0;
  fake.queries.length = 0;
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", aggType: "count" },
    { name: "orders.channel", kind: "dimension" },
    { name: "orders.created_at", kind: "dimension" },
  ]);
});
function context(): Context {
  return {
    person: {
      email: "sam@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    timezone: "America/New_York",
    weekStart: "monday",
    repoDir: "/nowhere",
    now: () => new Date("2026-11-18T14:00:00Z"),
    surface: { name: "cli" },
  };
}
function reply(channels: number, day: string) {
  return {
    annotation: {
      measures: { "orders.count": { title: "Count", type: "number" } },
      dimensions: { "orders.channel": { title: "Channel", type: "string" } },
      timeDimensions: { "orders.created_at.day": { title: "Day", type: "time", granularity: {} } },
    },
    data: Array.from({ length: channels }, (_, i) => ({
      "orders.channel": String(i),
      "orders.created_at.day": `${day}T00:00:00.000`,
      "orders.count": "1",
    })),
  };
}

it.each([
  [101, 1],
  [1, 101],
  [100, 100],
])(
  "caps filled rows independently for %i current and %i prior channels",
  async (current, prior) => {
    const response = (query: unknown) =>
      JSON.stringify(query).includes("2026-01-01")
        ? reply(current, "2026-01-01")
        : reply(prior, "2025-09-23");
    fake.replies.push(response, response);
    const result = await runDataset(context(), { app, dataset: "daily", inputs: { range } });
    expect(result.current.rows).toHaveLength(Math.min(10_000, current * 100));
    expect(result.current.truncated).toBe(current > 100);
    expect(result.comparison?.rows).toHaveLength(Math.min(10_000, prior * 100));
    expect(result.comparison?.truncated).toBe(prior > 100);
    expect(result.current.rows[0]).toMatchObject({ "orders.count": 1 });
    expect(result.current.rows.at(-1)).toMatchObject({ "orders.count": 0 });
  },
);

it("does not claim truncation when the fill safeguard keeps all original rows", async () => {
  fake.replies.push(reply(501, "2026-01-01"));
  const result = await runDataset(context(), {
    app,
    dataset: "daily",
    inputs: {
      range: { operator: "between", start: "2026-01-01", end: "2026-04-10" },
    },
  });
  expect(result.current.rows).toHaveLength(501);
  expect(result.current.truncated).toBe(false);
});
