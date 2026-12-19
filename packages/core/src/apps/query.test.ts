import { describe, expect, it } from "bun:test";
import { cubeQuery, type ResolvedValue } from "./query.ts";
import { savedOperators } from "./filter-sources.ts";
import type { CubeDataset } from "@dipper/contracts";

const TOTALS: CubeDataset = {
  measures: ["orders.net_revenue"],
  timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
};
const member = "orders.ordered_at";

function datesFor(range: ResolvedValue) {
  const query = cubeQuery(TOTALS, { range }, "monday");
  return { timeDimensions: query.timeDimensions, filters: query.filters };
}

describe("cubeQuery", () => {
  it("copies the dataset's members, order, and limit", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      dimensions: ["orders.channel"],
      order: [["orders.count", "desc"]],
      limit: 10,
    };
    expect(cubeQuery(dataset, {}, "monday")).toEqual({
      measures: ["orders.count"],
      dimensions: ["orders.channel"],
      order: [["orders.count", "desc"]],
      limit: 10,
    });
  });

  it("asks for the dataset's segments by name, beside its filters", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      segments: ["orders.returning_customers"],
      filters: [{ member: "orders.channel", operator: "equals", values: ["web"] }],
    };
    expect(cubeQuery(dataset, {}, "monday")).toEqual({
      measures: ["orders.count"],
      segments: ["orders.returning_customers"],
      filters: [{ member: "orders.channel", operator: "equals", values: ["web"] }],
    });
  });

  it("turns one period into the time dimension's first and last day", () => {
    const range = { match: "in", spans: [{ start: "2026-11-01", end: "2026-11-18" }] } as const;
    expect(datesFor(range)).toEqual({
      timeDimensions: [{ dimension: member, dateRange: ["2026-11-01", "2026-11-17"] }],
      filters: undefined,
    });
  });

  it("leaves dates unlimited when the date input is empty", () => {
    expect(datesFor(null)).toEqual({ timeDimensions: undefined, filters: undefined });
  });

  it("keeps the granularity with no dates, and maps weeks to the client's week", () => {
    const weekly: CubeDataset = {
      measures: ["orders.count"],
      timeDimension: { dimension: member, granularity: "week", dateRange: "$range" },
    };
    expect(cubeQuery(weekly, { range: null }, "monday").timeDimensions).toEqual([
      { dimension: member, granularity: "week" },
    ]);
    expect(cubeQuery(weekly, { range: null }, "sunday").timeDimensions).toEqual([
      { dimension: member, granularity: "week_sunday" },
    ]);
  });

  it("turns open ends into filters", () => {
    const after = { match: "in", spans: [{ start: "2026-11-01", end: null }] } as const;
    const before = { match: "in", spans: [{ start: null, end: "2026-11-01" }] } as const;
    expect(datesFor(after).filters).toEqual([
      { member, operator: "afterOrOnDate", values: ["2026-11-01"] },
    ]);
    expect(datesFor(before).filters).toEqual([
      { member, operator: "beforeDate", values: ["2026-11-01"] },
    ]);
  });

  it("turns periods with gaps into one or filter", () => {
    const range = {
      match: "in",
      spans: [
        { start: "2026-01-01", end: "2026-02-01" },
        { start: "2026-03-01", end: "2026-04-01" },
      ],
    } as const;
    expect(datesFor(range)).toEqual({
      timeDimensions: undefined,
      filters: [
        {
          or: [
            { member, operator: "inDateRange", values: ["2026-01-01", "2026-01-31"] },
            { member, operator: "inDateRange", values: ["2026-03-01", "2026-03-31"] },
          ],
        },
      ],
    });
  });

  it("turns exclusions into one filter per period", () => {
    const range = { match: "not_in", spans: [{ start: "2026-11-01", end: "2026-12-01" }] } as const;
    expect(datesFor(range).filters).toEqual([
      { member, operator: "notInDateRange", values: ["2026-11-01", "2026-11-30"] },
    ]);
  });

  it("turns checks for empty dates into set and notSet", () => {
    expect(datesFor({ match: "null" }).filters).toEqual([{ member, operator: "notSet" }]);
    expect(datesFor({ match: "not_null" }).filters).toEqual([{ member, operator: "set" }]);
  });

  it("fills filter values from inputs, and drops a filter whose input is empty", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      filters: [
        { member: "orders.channel", operator: "equals", values: ["$channel"] },
        { member: "orders.net_revenue", operator: "gt", values: ["$floor"] },
        { member: "orders.ordered_at", operator: "afterOrOnDate", values: ["$range.start"] },
        { member: "orders.ordered_at", operator: "beforeDate", values: ["$range.end"] },
        { member: "orders.channel", operator: "set" },
      ],
    };
    const range = { match: "in", spans: [{ start: "2026-11-01", end: null }] } as const;
    expect(cubeQuery(dataset, { channel: "online", floor: null, range }, "monday").filters).toEqual(
      [
        { member: "orders.channel", operator: "equals", values: ["online"] },
        { member: "orders.ordered_at", operator: "afterOrOnDate", values: ["2026-11-01"] },
        { member: "orders.channel", operator: "set" },
      ],
    );
  });

  it("matches the picker’s saved comparisons on scalar edits and reset but uses explicit equality on both sources", () => {
    const source = (operator: "gt" | "lt"): CubeDataset => ({
      measures: ["orders.count"],
      filters: [{ member: "orders.size", operator, values: ["$minimum"] }],
    });
    const datasets = { cost: source("gt"), ratio: source("lt") };
    const comparisons = (minimum: ResolvedValue) =>
      Object.values(datasets).map((dataset) => cubeQuery(dataset, { minimum }, "monday").filters);
    const saved = savedOperators({ datasets }, "minimum");
    expect(saved).toEqual(["gt", "lt"]);
    for (const value of [20, 10]) {
      expect(comparisons(value)).toEqual(
        saved.map((operator) => [{ member: "orders.size", operator, values: [String(value)] }]),
      );
    }
    expect(comparisons({ op: "equals", args: [20] })).toEqual([
      [{ member: "orders.size", operator: "equals", values: ["20"] }],
      [{ member: "orders.size", operator: "equals", values: ["20"] }],
    ]);
  });

  it("expands several input choices into the same Cube predicate", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
    };
    const query = cubeQuery(dataset, { channel: ["online", "in store"] }, "monday");
    expect(query.filters).toEqual([
      { member: "orders.channel", operator: "equals", values: ["online", "in store"] },
    ]);
  });

  it("fills nested groups, keeping active branches when a bound input is empty", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      filters: [
        {
          or: [
            { member: "orders.channel", operator: "equals", values: ["$channel"] },
            {
              and: [
                { member: "orders.discount", operator: "set" },
                { member: "orders.net_revenue", operator: "gt", values: ["$floor"] },
              ],
            },
          ],
        },
      ],
    };
    expect(cubeQuery(dataset, { channel: "online", floor: null }, "monday").filters).toEqual([
      {
        or: [
          { member: "orders.channel", operator: "equals", values: ["online"] },
          { and: [{ member: "orders.discount", operator: "set" }] },
        ],
      },
    ]);
  });

  it("omits a filter group when every branch's input is empty", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      filters: [{ or: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }] }],
    };
    expect(cubeQuery(dataset, { channel: null }, "monday").filters).toBeUndefined();
  });

  it("writes fixed filter values as text, as Cube takes them", () => {
    const dataset: CubeDataset = {
      measures: ["orders.count"],
      filters: [{ member: "orders.net_revenue", operator: "gt", values: [100, true] }],
    };
    expect(cubeQuery(dataset, {}, "monday").filters).toEqual([
      { member: "orders.net_revenue", operator: "gt", values: ["100", "true"] },
    ]);
  });
});
