import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import type { Weekday } from "../dates/calendar.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runDataset } from "./run.ts";
import type { App } from "@dipper/contracts";

const APP: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: {
      type: "date_range",
      default: { operator: "in_current", unit: "month", compare: "previous_period" },
    },
  },
  datasets: {
    totals: {
      measures: ["orders.net_revenue"],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      compare: true,
    },
    weekly: {
      measures: ["orders.net_revenue"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "week", dateRange: "$range" },
    },
    trend: {
      measures: ["orders.net_revenue"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "week", dateRange: "$range" },
      compare: true,
    },
    capped: {
      measures: ["orders.net_revenue"],
      filters: [{ member: "orders.ordered_at", operator: "beforeDate", values: ["$range.end"] }],
    },
  },
  layout: [],
};

const revenue = (value: string, extra: Record<string, string> = {}) => ({
  annotation: {
    measures: { "orders.net_revenue": { title: "Net revenue", type: "number" } },
    dimensions: {},
    timeDimensions: Object.fromEntries(
      Object.keys(extra).map((name) => [
        name,
        { title: "Ordered at", type: "time", granularity: { name: "week_sunday" } },
      ]),
    ),
  },
  data: [{ "orders.net_revenue": value, ...extra }],
});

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
    { name: "orders.net_revenue", kind: "measure", aggType: "sum" },
    { name: "orders.ordered_at", kind: "dimension", granularities: ["week_sunday"] },
  ]);
});

/** A context at an instant, written with its New York offset. */
function contextAt(time: string, weekStart: Weekday = "monday"): Context {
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
    weekStart,
    repoDir: "/nowhere",
    now: () => new Date(time),
    surface: { name: "cli" },
  };
}

const dateRanges = () =>
  fake.queries.map((query) =>
    typeof query === "object" && query !== null && "timeDimensions" in query
      ? query.timeDimensions
      : undefined,
  );

describe("runDataset", () => {
  it("runs both periods and stops both at yesterday when the range reaches today", async () => {
    const reply = (query: unknown) =>
      revenue(JSON.stringify(query).includes("2026-11-01") ? "170" : "150");
    fake.replies.push(reply, reply);
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app: APP,
      dataset: "totals",
      inputs: {},
    });
    // The two loads run at once, so they can arrive in either order.
    expect(dateRanges()).toHaveLength(2);
    expect(dateRanges()).toEqual<unknown>(
      expect.arrayContaining([
        [{ dimension: "orders.ordered_at", dateRange: ["2026-11-01", "2026-11-17"] }],
        [{ dimension: "orders.ordered_at", dateRange: ["2026-10-01", "2026-10-17"] }],
      ]),
    );
    expect(result).toEqual({
      columns: [
        { name: "orders.net_revenue", title: "Net revenue", type: "number", aggType: "sum" },
      ],
      current: {
        dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-17" }] },
        rows: [{ "orders.net_revenue": 170 }],
        truncated: false,
      },
      comparison: {
        compare: "previous_period",
        dates: { match: "in", periods: [{ first: "2026-10-01", last: "2026-10-17" }] },
        rows: [{ "orders.net_revenue": 150 }],
        truncated: false,
      },
      note: null,
    });
  });

  it("uses today in the client's time zone, not UTC", async () => {
    fake.replies.push(revenue("1"), revenue("1"));
    // 23:30 on October 31 in New York is already November 1 in UTC.
    const result = await runDataset(contextAt("2026-10-31T23:30-04:00"), {
      app: APP,
      dataset: "totals",
      inputs: {},
    });
    expect(result.current.dates).toEqual({
      match: "in",
      periods: [{ first: "2026-10-01", last: "2026-10-30" }],
    });
  });

  it("runs the period so far with no comparison on its first day, and says why", async () => {
    fake.replies.push(revenue("5"));
    const result = await runDataset(contextAt("2026-11-01T09:00-05:00"), {
      app: APP,
      dataset: "totals",
      inputs: {},
    });
    expect(fake.queries).toHaveLength(1);
    expect(result.current.dates).toEqual({
      match: "in",
      periods: [{ first: "2026-11-01", last: "2026-11-01" }],
    });
    expect(result.comparison).toBeNull();
    expect(result.note).toMatch(/nothing to compare/);
  });

  it("runs no comparison when the viewer picks none", async () => {
    fake.replies.push(revenue("5"));
    const range = { operator: "in_current", unit: "month" };
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app: APP,
      dataset: "totals",
      inputs: { range },
    });
    expect(fake.queries).toHaveLength(1);
    expect(result.current.dates?.periods).toEqual([{ first: "2026-11-01", last: "2026-11-18" }]);
    expect(result).toMatchObject({ comparison: null, note: null });
  });

  it("stops every dataset that reads a compared input at yesterday, fetching no comparison", async () => {
    fake.replies.push(revenue("5"), revenue("5"));
    const context = contextAt("2026-11-18T09:00-05:00");
    const weekly = await runDataset(context, { app: APP, dataset: "weekly", inputs: {} });
    await runDataset(context, { app: APP, dataset: "capped", inputs: {} });
    expect(fake.queries).toEqual([
      expect.objectContaining({
        timeDimensions: [
          {
            dimension: "orders.ordered_at",
            granularity: "week",
            dateRange: ["2026-11-01", "2026-11-17"],
          },
        ],
      }),
      expect.objectContaining({
        filters: [{ member: "orders.ordered_at", operator: "beforeDate", values: ["2026-11-18"] }],
      }),
    ]);
    expect(weekly).toMatchObject({
      current: { dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-17" }] } },
      comparison: null,
      note: null,
    });
  });

  it("cuts no dataset when there is no comparison, and only compare: true ones say why", async () => {
    fake.replies.push(revenue("5"), revenue("5"));
    const firstDay = await runDataset(contextAt("2026-11-01T09:00-05:00"), {
      app: APP,
      dataset: "capped",
      inputs: {},
    });
    const range = { operator: "not_in_current", unit: "month", compare: "previous_period" };
    const excluded = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app: APP,
      dataset: "weekly",
      inputs: { range },
    });
    const member = "orders.ordered_at";
    expect(fake.queries).toEqual([
      expect.objectContaining({
        filters: [{ member, operator: "beforeDate", values: ["2026-11-02"] }],
      }),
      expect.objectContaining({
        filters: [{ member, operator: "notInDateRange", values: ["2026-11-01", "2026-11-18"] }],
      }),
    ]);
    expect(firstDay).toMatchObject({ comparison: null, note: null });
    expect(excluded).toMatchObject({ comparison: null, note: null });
  });

  it("buckets weeks by the client's week, under Cube's usual column name", async () => {
    fake.replies.push(revenue("5", { "orders.ordered_at.week_sunday": "2026-11-15T00:00:00.000" }));
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00", "sunday"), {
      app: APP,
      dataset: "weekly",
      inputs: {},
    });
    expect(dateRanges()).toEqual([
      [
        {
          dimension: "orders.ordered_at",
          granularity: "week_sunday",
          dateRange: ["2026-11-01", "2026-11-17"],
        },
      ],
    ]);
    expect(result.columns.map((column) => column.name)).toEqual([
      "orders.ordered_at.week",
      "orders.net_revenue",
    ]);
    expect(result.current.rows).toEqual([
      { "orders.ordered_at.week": "2026-11-01T00:00:00.000", "orders.net_revenue": 0 },
      { "orders.ordered_at.week": "2026-11-08T00:00:00.000", "orders.net_revenue": 0 },
      { "orders.ordered_at.week": "2026-11-15T00:00:00.000", "orders.net_revenue": 5 },
    ]);
  });

  it("gives a sum over no orders 0, where Cube answers null", async () => {
    const empty = { ...revenue("0"), data: [{ "orders.net_revenue": null }] };
    fake.replies.push(
      () => empty,
      () => empty,
    );
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app: APP,
      dataset: "totals",
      inputs: {},
    });
    expect(result.current.rows).toEqual([{ "orders.net_revenue": 0 }]);
    expect(result.comparison?.rows).toEqual([{ "orders.net_revenue": 0 }]);
  });

  it("fills the weeks Cube leaves out in both periods", async () => {
    const week = { "orders.ordered_at.week": "2026-11-09T00:00:00.000" };
    // The current period has one week with orders, and the comparison has none.
    const reply = (query: unknown) =>
      JSON.stringify(query).includes("2026-11-02")
        ? revenue("800", week)
        : { ...revenue("0", week), data: [] };
    fake.replies.push(reply, reply);
    const range = {
      operator: "between",
      start: "2026-11-02",
      end: "2026-11-15",
      compare: "previous_period",
    };
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app: APP,
      dataset: "trend",
      inputs: { range },
    });
    expect(result).toEqual({
      columns: [
        { name: "orders.ordered_at.week", title: "Ordered at", type: "time" },
        { name: "orders.net_revenue", title: "Net revenue", type: "number", aggType: "sum" },
      ],
      current: {
        dates: { match: "in", periods: [{ first: "2026-11-02", last: "2026-11-15" }] },
        rows: [
          { "orders.ordered_at.week": "2026-11-02T00:00:00.000", "orders.net_revenue": 0 },
          { "orders.ordered_at.week": "2026-11-09T00:00:00.000", "orders.net_revenue": 800 },
        ],
        truncated: false,
      },
      comparison: {
        compare: "previous_period",
        dates: { match: "in", periods: [{ first: "2026-10-19", last: "2026-11-01" }] },
        rows: [
          { "orders.ordered_at.week": "2026-10-19T00:00:00.000", "orders.net_revenue": 0 },
          { "orders.ordered_at.week": "2026-10-26T00:00:00.000", "orders.net_revenue": 0 },
        ],
        truncated: false,
      },
      note: null,
    });
  });

  it("says which period Cube left rows out of", async () => {
    const reply = (query: unknown) => {
      const one = revenue("1");
      const many = Array.from({ length: 10_001 }, () => one.data[0]);
      return JSON.stringify(query).includes("2026-11-01") ? { ...one, data: many } : one;
    };
    fake.replies.push(reply, reply);
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app: APP,
      dataset: "totals",
      inputs: {},
    });
    expect(result.current.rows).toHaveLength(10_000);
    expect(result.current.truncated).toBe(true);
    expect(result.comparison?.truncated).toBe(false);
  });

  it("asks Cube for a table's totals without the grouping, order, or limit", async () => {
    const app: App = {
      ...APP,
      datasets: {
        top: {
          measures: ["orders.net_revenue"],
          dimensions: ["orders.channel"],
          segments: ["orders.returning_customers"],
          timeDimension: {
            dimension: "orders.ordered_at",
            granularity: "week",
            dateRange: "$range",
          },
          filters: [{ member: "orders.channel", operator: "notEquals", values: ["Gift"] }],
          order: [["orders.net_revenue", "desc"]],
          limit: 2,
        },
      },
      layout: [{ id: "t", type: "table", dataset: "top", totals: true }],
    };
    fake.members
      .get("everyone")
      ?.push(
        { name: "orders.channel", kind: "dimension" },
        { name: "orders.returning_customers", kind: "segment" },
      );
    const reply = (query: unknown) =>
      revenue(JSON.stringify(query).includes('orders.channel"]') ? "170" : "999");
    fake.replies.push(reply, reply);
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app,
      dataset: "top",
      inputs: {},
    });
    expect(result.totals).toEqual({ "orders.net_revenue": 999 });
    expect(result.current.rows).toEqual([{ "orders.net_revenue": 170 }]);
    // Cube's client adds the row limit and the time zone to every query.
    // The totals keep the dataset's segments, so they count the same rows.
    expect(fake.queries).toContainEqual({
      measures: ["orders.net_revenue"],
      segments: ["orders.returning_customers"],
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-11-01", "2026-11-17"] }],
      filters: [{ member: "orders.channel", operator: "notEquals", values: ["Gift"] }],
      limit: 10_001,
      timezone: "America/New_York",
    });
  });

  it("asks for no totals when no table over the dataset shows them", async () => {
    fake.replies.push(revenue("1"));
    const app: App = { ...APP, layout: [{ id: "t", type: "table", dataset: "capped" }] };
    const result = await runDataset(contextAt("2026-11-18T09:00-05:00"), {
      app,
      dataset: "capped",
      inputs: {},
    });
    expect(result.totals).toBeUndefined();
    expect(fake.queries).toHaveLength(1);
  });

  it("answers not_found for a dataset the app doesn't have", async () => {
    expect(
      await rejectionOf(
        runDataset(contextAt("2026-11-18T09:00-05:00"), {
          app: APP,
          dataset: "toString",
          inputs: {},
        }),
      ),
    ).toMatchObject({ code: "not_found", message: "App sales has no dataset toString." });
  });
});
