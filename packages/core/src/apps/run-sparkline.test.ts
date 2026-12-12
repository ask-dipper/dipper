import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runSparkline } from "./run.ts";
import type { App } from "@dipper/contracts";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: { range: { type: "date_range" } },
  datasets: {
    totals: {
      measures: ["orders.count"],
      timeDimension: { dimension: "orders.created_at", dateRange: "$range" },
      compare: true,
    },
    margin: { source: "derived", sql: "SELECT 1 AS margin" },
  },
  // A table with totals over the dataset, which a sparkline doesn't read.
  layout: [{ id: "t", type: "table", dataset: "totals", totals: true }],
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
    { name: "orders.created_at", kind: "dimension" },
  ]);
});

const context = (): Context => ({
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
});

/** Cube's rows for these days, a count of 1 on each. */
function reply(unit: string, days: readonly string[]) {
  const column = `orders.created_at.${unit}`;
  return {
    annotation: {
      measures: { "orders.count": { title: "Count", type: "number" } },
      dimensions: {},
      timeDimensions: { [column]: { title: "Created", type: "time", granularity: {} } },
    },
    data: days.map((day) => ({ [column]: `${day}T00:00:00.000`, "orders.count": "1" })),
  };
}

const granularities = () =>
  fake.queries.map((query) =>
    typeof query === "object" && query !== null && "timeDimensions" in query
      ? query.timeDimensions
      : undefined,
  );

describe("runSparkline", () => {
  it("splits a week by day, with the period before, and no totals", async () => {
    const range = {
      operator: "between",
      start: "2026-11-09",
      end: "2026-11-15",
      compare: "previous_period",
    };
    const response = (query: unknown) =>
      JSON.stringify(query).includes("2026-11-09")
        ? reply("day", ["2026-11-09", "2026-11-10"])
        : reply("day", ["2026-11-02"]);
    fake.replies.push(response, response);
    const result = await runSparkline(context(), {
      app,
      dataset: "totals",
      inputs: { range },
    });
    expect(granularities()).toEqual<unknown>(
      expect.arrayContaining([
        [
          {
            dimension: "orders.created_at",
            granularity: "day",
            dateRange: ["2026-11-09", "2026-11-15"],
          },
        ],
        [
          {
            dimension: "orders.created_at",
            granularity: "day",
            dateRange: ["2026-11-02", "2026-11-08"],
          },
        ],
      ]),
    );
    // A row for each of the 7 days, with the ones Cube left out as 0.
    expect(result.current.rows.map((row) => row["orders.count"])).toEqual([1, 1, 0, 0, 0, 0, 0]);
    expect(result.comparison?.rows.map((row) => row["orders.count"])).toEqual([
      1, 0, 0, 0, 0, 0, 0,
    ]);
    expect(result.totals).toBeUndefined();
  });

  it("splits a quarter by week", async () => {
    const range = { operator: "between", start: "2026-07-06", end: "2026-10-04" };
    fake.replies.push(reply("week", ["2026-07-06"]));
    await runSparkline(context(), {
      app,
      dataset: "totals",
      inputs: { range },
    });
    expect(granularities()).toEqual([
      [
        {
          dimension: "orders.created_at",
          granularity: "week",
          dateRange: ["2026-07-06", "2026-10-04"],
        },
      ],
    ]);
  });

  it("refuses a derived dataset, which can't be split by date", async () => {
    expect(
      await rejectionOf(runSparkline(context(), { app, dataset: "margin", inputs: {} })),
    ).toMatchObject({ code: "invalid_input" });
    expect(fake.queries).toEqual([]);
  });
});
