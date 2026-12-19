import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runDataset, runSparkline } from "./run.ts";
import { applyOp } from "./ops/apply.ts";
import { checkApp } from "./check.ts";
import { parseDocument } from "yaml";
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

it("remaps a KPI's separate comparison and trend without changing dates or the other KPI", async () => {
  const base = {
    measures: ["orders.count"],
    timeDimension: { dimension: "orders.created_at", dateRange: "$range" },
    filters: [{ member: "orders.country", operator: "equals", values: ["$country"] }],
    compare: true,
  };
  const doc = parseDocument(
    JSON.stringify({
      ...app,
      inputs: { ...app.inputs, country: { type: "select", options: ["US"] } },
      datasets: {
        primary: base,
        other: base,
        trend: { ...base, timeDimension: { ...base.timeDimension, granularity: "day" } },
      },
      layout: ["one", "two"].map((id, i) => ({
        id,
        type: "kpi",
        at: { x: i * 6, y: 0, w: 6, h: 12 },
        dataset: "primary",
        field: "orders.count",
        sparkline: "trend",
        compare: { dataset: "other", field: "orders.count", label: "Target" },
      })),
    }),
  );
  const edited = applyOp(
    doc,
    {
      op: "input.configure",
      name: "country",
      connections: ["other", "trend"].map((source) => ({ card: "one", source, field: null })),
    },
    "monday",
  );
  const checked = checkApp(edited.toJS(), "monday");
  if (!checked.ok) {
    throw new Error(checked.problems.join(" "));
  }
  expect(checked.app.layout).toMatchObject([
    { dataset: "primary", compare: { dataset: "other_2" }, sparkline: "trend_2" },
    { dataset: "primary", compare: { dataset: "other" }, sparkline: "trend" },
  ]);
  fake.members.get("everyone")?.push({ name: "orders.country", kind: "dimension" });
  const range = {
    operator: "between",
    start: "2026-11-09",
    end: "2026-11-15",
    compare: "previous_period",
  };
  const answer = (query: unknown) =>
    reply("day", [JSON.stringify(query).includes("2026-11-09") ? "2026-11-09" : "2026-11-02"]);
  for (const dataset of ["trend", "trend_2"]) {
    fake.replies.push(answer, answer);
    const result = await runDataset(context(), {
      app: checked.app,
      dataset,
      inputs: { range, country: "US" },
    });
    expect(result.current.dates).toEqual({
      match: "in",
      periods: [{ first: "2026-11-09", last: "2026-11-15" }],
    });
    expect(result.comparison?.dates).toEqual({
      match: "in",
      periods: [{ first: "2026-11-02", last: "2026-11-08" }],
    });
    expect(result.current.rows.map((row) => row["orders.count"])).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(result.comparison?.rows.map((row) => row["orders.count"])).toEqual([
      1, 0, 0, 0, 0, 0, 0,
    ]);
  }
  for (const query of fake.queries.slice(0, 2)) {
    expect(query).toMatchObject({
      filters: [{ member: "orders.country", operator: "equals", values: ["US"] }],
    });
  }
  for (const query of fake.queries.slice(2)) {
    expect(query).not.toHaveProperty("filters");
  }
});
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
