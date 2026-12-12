import { describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { datedQuery } from "./check.ts";
import { alertQueryOf } from "./from-dataset.ts";
import { presetSql } from "./preset.ts";

const APP: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: {
      type: "date_range",
      default: { operator: "in_last", count: 7, unit: "day", completed: true },
    },
    channel: { type: "select", options: { dimension: "orders.channel" } },
  },
  datasets: {
    revenue: {
      measures: ["orders.net_revenue"],
      dimensions: ["orders.channel"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "day", dateRange: "$range" },
      filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
      order: [["orders.net_revenue", "desc"]],
      limit: 10,
      compare: true,
    },
    all: { measures: ["orders.net_revenue"] },
    returning: { measures: ["orders.net_revenue"], segments: ["orders.returning_customers"] },
    grouped: { dimensions: ["orders.channel"] },
    share: { source: "derived", sql: "SELECT 1 AS n FROM revenue" },
  },
  layout: [],
};

describe("alertQueryOf", () => {
  it("copies the measures and the page's input values, without the grouping", () => {
    const range = { operator: "in_current", unit: "month", compare: "previous_period" };
    expect(alertQueryOf(APP, "revenue", { channel: "web", range }, "monday")).toEqual({
      measures: ["orders.net_revenue"],
      filters: [{ member: "orders.channel", operator: "equals", values: ["web"] }],
      // The dates stay relative, and the page's comparison is left behind.
      dates: { dimension: "orders.ordered_at", range: { operator: "in_current", unit: "month" } },
    });
  });

  it("takes each input's default, and drops a filter whose input has no value", () => {
    expect(alertQueryOf(APP, "revenue", {}, "monday")).toEqual({
      measures: ["orders.net_revenue"],
      dates: {
        dimension: "orders.ordered_at",
        range: { operator: "in_last", count: 7, unit: "day", completed: true },
      },
    });
    expect(alertQueryOf(APP, "revenue", { range: null }, "monday")).toEqual({
      measures: ["orders.net_revenue"],
    });
    expect(alertQueryOf(APP, "all", {}, "monday")).toEqual({ measures: ["orders.net_revenue"] });
  });

  it("keeps the dataset's segments, so the alert checks the same rows", () => {
    expect(alertQueryOf(APP, "returning", {}, "monday")).toEqual({
      measures: ["orders.net_revenue"],
      segments: ["orders.returning_customers"],
    });
  });

  it("refuses a derived dataset, and one with no measure", () => {
    expect(() => alertQueryOf(APP, "share", {}, "monday")).toThrow(/can't start from one yet/);
    expect(() => alertQueryOf(APP, "grouped", {}, "monday")).toThrow(/has no measure/);
  });
});

describe("datedQuery", () => {
  // Wednesday, Nov 18, 2026, 9:00 AM in New York.
  const context: Pick<Context, "timezone" | "weekStart" | "now"> = {
    timezone: "America/New_York",
    weekStart: "monday",
    now: () => new Date("2026-11-18T14:00:00.000Z"),
  };
  const dated = (query: Parameters<typeof datedQuery>[1]) => datedQuery(context, query);

  it("works out the dates for today, as a date range on the time dimension", () => {
    const range = { operator: "in_last", count: 7, unit: "day", completed: true } as const;
    const query = { measures: ["orders.net_revenue"] };
    expect(dated({ ...query, dates: { dimension: "orders.ordered_at", range } })).toEqual({
      ...query,
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-11-11", "2026-11-17"] }],
    });
  });

  it("sets the range on a time dimension the query already groups by", () => {
    const range = { operator: "in_current", unit: "month" } as const;
    const grouped = {
      measures: ["orders.net_revenue"],
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day" as const }],
    };
    expect(dated({ ...grouped, dates: { dimension: "orders.ordered_at", range } })).toEqual({
      ...grouped,
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "day",
          dateRange: ["2026-11-01", "2026-11-18"],
        },
      ],
    });
  });

  it("turns an open range into a filter, and leaves a query with no dates alone", () => {
    const range = { operator: "after", date: "2026-11-01" } as const;
    const query = { measures: ["orders.net_revenue"], filters: [] };
    expect(dated({ ...query, dates: { dimension: "orders.ordered_at", range } })).toEqual({
      measures: ["orders.net_revenue"],
      filters: [{ member: "orders.ordered_at", operator: "afterOrOnDate", values: ["2026-11-02"] }],
    });
    expect(dated(query)).toEqual(query);
  });
});

describe("presetSql", () => {
  it("writes a check against a typed threshold, false when there is no value", () => {
    const preset = {
      measure: "orders.net_revenue",
      comparison: "above",
      threshold: 50_000,
    } as const;
    expect(presetSql(preset)).toBe(
      [
        "SELECT orders_net_revenue AS value,",
        "  50000 AS threshold,",
        "  coalesce(orders_net_revenue > 50000, false) AS triggered",
        "FROM result",
      ].join("\n"),
    );
    expect(presetSql({ ...preset, comparison: "below" })).toContain("< 50000");
    expect(presetSql({ ...preset, comparison: "reaches" })).toContain(">= 50000");
  });

  it("writes a check against a target in the same query", () => {
    const target = { target: "budget.revenue_target" };
    expect(
      presetSql({ measure: "orders.net_revenue", comparison: "reaches", threshold: target }),
    ).toContain("coalesce(orders_net_revenue >= budget_revenue_target, false) AS triggered");
  });
});
