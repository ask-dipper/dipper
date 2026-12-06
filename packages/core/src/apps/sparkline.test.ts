import { describe, expect, it } from "vitest";
import type { Resolved } from "../dates/resolve.ts";
import type { App, Component, Dataset } from "@dipper/contracts";
import { bucketed, sparklineBucket, sparklineProblems } from "./sparkline.ts";

const span = (start: string, end: string): Resolved => ({ match: "in", spans: [{ start, end }] });

describe("sparklineBucket", () => {
  it("draws a month or less by day", () => {
    expect(sparklineBucket(span("2026-11-11", "2026-11-18"))).toBe("day");
    expect(sparklineBucket(span("2026-10-01", "2026-11-01"))).toBe("day");
  });

  it("draws up to half a year by week", () => {
    // The last 8 completed weeks.
    expect(sparklineBucket(span("2026-09-21", "2026-11-16"))).toBe("week");
    expect(sparklineBucket(span("2026-07-01", "2026-12-30"))).toBe("week");
  });

  it("counts from the first day kept to the last across several periods", () => {
    const quarters: Resolved = {
      match: "in",
      spans: [
        { start: "2026-07-01", end: "2026-10-01" },
        { start: "2026-01-01", end: "2026-04-01" },
      ],
    };
    expect(sparklineBucket(quarters)).toBe("month");
  });

  it("draws open-ended dates, exclusions, and no dates by month", () => {
    expect(sparklineBucket({ match: "in", spans: [{ start: "2026-11-01", end: null }] })).toBe(
      "month",
    );
    expect(sparklineBucket({ match: "not_in", spans: [] })).toBe("month");
    expect(sparklineBucket({ match: "null" })).toBe("month");
    expect(sparklineBucket(null)).toBe("month");
  });
});

describe("bucketed", () => {
  it("adds the bucket to the dataset's date, keeping the rest", () => {
    const totals: Dataset = {
      measures: ["sales.net_revenue"],
      timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
      compare: true,
    };
    expect(bucketed(totals, "week")).toEqual({
      measures: ["sales.net_revenue"],
      timeDimension: { dimension: "sales.happened_at", granularity: "week", dateRange: "$range" },
      compare: true,
    });
  });
});

const DATASETS: Readonly<Record<string, Dataset>> = {
  totals: {
    measures: ["sales.net_revenue"],
    timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
    compare: true,
  },
  by_channel: {
    measures: ["sales.net_revenue"],
    dimensions: ["sales.channel"],
    timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
  },
  weekly: {
    measures: ["sales.net_revenue"],
    timeDimension: { dimension: "sales.happened_at", granularity: "week", dateRange: "$range" },
  },
  undated: { measures: ["sales.net_revenue"] },
  other_dates: {
    measures: ["sales.net_revenue"],
    timeDimension: { dimension: "sales.happened_at", granularity: "day", dateRange: "$other" },
  },
  orders_daily: {
    measures: ["orders.count"],
    timeDimension: { dimension: "orders.ordered_at", granularity: "day", dateRange: "$range" },
  },
  margin: { source: "derived", sql: "SELECT 0.4 AS margin" },
  margin_daily: { source: "derived", sql: "SELECT 0.4 AS margin" },
};

/** The problems with one KPI's sparkline on this dataset. */
function problemsOf(dataset: string, sparkline: boolean | string, field = "sales.net_revenue") {
  const kpi: Component = { id: "rev", type: "kpi", dataset, field, sparkline };
  const app: App = { id: "sales", title: "Sales", datasets: DATASETS, layout: [kpi] };
  return sparklineProblems(app);
}

describe("sparklineProblems", () => {
  it("takes true on a Cube dataset with dates and no grouping", () => {
    expect(problemsOf("totals", true)).toEqual([]);
    expect(problemsOf("totals", false)).toEqual([]);
  });

  it("refuses true where the dataset can't be split by date", () => {
    expect(problemsOf("margin", true, "margin")).toEqual([
      "rev has sparkline: true, but dataset margin is derived, and Dipper can't split SQL by date. Name a dataset for the sparkline instead, such as one with the same SQL over rows by day.",
    ]);
    expect(problemsOf("undated", true)).toEqual([
      "rev has sparkline: true, but dataset undated has no timeDimension to split by date.",
    ]);
    expect(problemsOf("weekly", true)).toEqual([
      "rev has sparkline: true, but dataset weekly is already grouped by week, so it has more than one row for the number.",
    ]);
    expect(problemsOf("by_channel", true)).toEqual([
      "rev has sparkline: true, but dataset by_channel is grouped by sales.channel, so its sparkline would be a line for each group.",
    ]);
  });

  it("takes a named dataset with the field, a bucket, and the KPI's dates", () => {
    expect(problemsOf("totals", "weekly")).toEqual([]);
    expect(problemsOf("margin", "margin_daily", "margin")).toEqual([]);
  });

  it("says what a named dataset is missing", () => {
    expect(problemsOf("totals", "nowhere")).toEqual([
      "rev's sparkline reads dataset nowhere, which the app doesn't declare.",
    ]);
    expect(problemsOf("totals", "orders_daily")).toEqual([
      "rev's sparkline dataset orders_daily doesn't have sales.net_revenue.",
    ]);
    expect(problemsOf("totals", "by_channel")).toEqual([
      "rev's sparkline dataset by_channel needs a timeDimension with a granularity, such as day.",
    ]);
    expect(problemsOf("totals", "other_dates")).toEqual([
      "rev's sparkline dataset other_dates needs dateRange $range, as dataset totals has, so the line covers the number's dates.",
    ]);
  });
});
