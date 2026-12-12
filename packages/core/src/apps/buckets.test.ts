import { describe, expect, it } from "bun:test";
import type { Column, QueryResult } from "../cube/schema.ts";
import type { Resolved, CubeDataset } from "@dipper/contracts";
import { fillBuckets, zeroEmptySums, type BucketCalendar } from "./buckets.ts";
import { renameWeekColumn } from "./weeks.ts";

const WEEKLY: CubeDataset = {
  measures: ["orders.count"],
  timeDimension: { dimension: "orders.ordered_at", granularity: "week", dateRange: "$range" },
};
const DAILY: CubeDataset = {
  measures: ["orders.count"],
  timeDimension: { dimension: "orders.ordered_at", granularity: "day", dateRange: "$range" },
};
const MONTHLY: CubeDataset = {
  measures: ["orders.count"],
  timeDimension: { dimension: "orders.ordered_at", granularity: "month", dateRange: "$range" },
};

const COUNT: Column = { name: "orders.count", title: "Count", type: "number", aggType: "count" };
const timeColumn = (unit: string): Column => ({
  name: `orders.ordered_at.${unit}`,
  title: "Ordered at",
  type: "time",
});

/** Cube's rows for one count per bucket, keyed by each bucket's first day. */
function counts(unit: string, counted: Record<string, number>): QueryResult {
  const name = `orders.ordered_at.${unit}`;
  return {
    columns: [timeColumn(unit), COUNT],
    rows: Object.entries(counted).map(([day, count]) => ({
      [name]: `${day}T00:00:00.000`,
      "orders.count": count,
    })),
    truncated: false,
  };
}

/** The filled rows as [first day of bucket, count]. */
function pairs(result: QueryResult, unit: string): [string, unknown][] {
  return result.rows.map((row) => [
    String(row[`orders.ordered_at.${unit}`]).slice(0, 10),
    row["orders.count"],
  ]);
}

const within = (start: string, end: string): Resolved => ({ match: "in", spans: [{ start, end }] });

// Sunday, February 22, through Saturday, March 14, 2026.
const THREE_WEEKS = within("2026-02-22", "2026-03-15");

describe("zeroEmptySums", () => {
  it("keeps a complete result and copies only rows with a missing count or sum", () => {
    const data = counts("day", { "2026-02-23": 3, "2026-02-24": 0 });
    expect(zeroEmptySums(data)).toBe(data);
    const missing = { "orders.ordered_at.day": "2026-02-25T00:00:00.000" };
    data.rows.push(missing);
    const changed = zeroEmptySums(data);
    expect(changed.rows[0]).toBe(data.rows[0]);
    expect(changed.rows[1]).toBe(data.rows[1]);
    expect(changed.rows[2]).toEqual({ ...missing, "orders.count": 0 });
    expect(data.rows[2]).not.toHaveProperty(["orders.count"]);
  });

  it("gives counts and sums Cube answers null 0, and leaves other measures and values alone", () => {
    const columns: Column[] = [
      { name: "orders.channel", title: "Channel", type: "string" },
      COUNT,
      { name: "orders.revenue", title: "Revenue", type: "number", aggType: "sum" },
      { name: "orders.average", title: "Average", type: "number", aggType: "avg" },
    ];
    const rows: [QueryResult["rows"][number], QueryResult["rows"][number]] = [
      {
        "orders.channel": null,
        "orders.count": null,
        "orders.revenue": null,
        "orders.average": null,
      },
      { "orders.channel": "online", "orders.count": 2, "orders.revenue": 5, "orders.average": 2.5 },
    ];
    expect(zeroEmptySums({ columns, rows, truncated: false })).toEqual({
      columns,
      truncated: false,
      rows: [
        { "orders.channel": null, "orders.count": 0, "orders.revenue": 0, "orders.average": null },
        rows[1],
      ],
    });
  });
});

it("keeps daily rows as they are even when weeks start on Sunday", () => {
  const data = counts("day", { "2026-02-23": 3 });
  expect(renameWeekColumn(data, "orders.ordered_at", "sunday")).toBe(data);
});

describe("fillBuckets", () => {
  it("reuses a complete ordered series and leaves the original alone when it needs sorting", () => {
    const sorted = counts("day", { "2026-02-23": 3, "2026-02-24": 5 });
    const reversed = { ...sorted, rows: sorted.rows.toReversed() };
    const calendar: BucketCalendar = { weekStart: "monday" };
    expect(fillBuckets(DAILY, null, sorted, calendar)).toBe(sorted);
    expect(fillBuckets(DAILY, null, reversed, calendar)).toEqual(sorted);
    expect(reversed.rows[0]).toBe(sorted.rows[1]);
  });

  it("keeps a single dimension's number, text, boolean and missing values distinct", () => {
    const column = "orders.ordered_at.day";
    const values = [null, "null", 0, "0", false, "false"];
    const rows = values.map((value) => ({
      channel: value,
      [column]: "2026-02-23T00:00:00.000",
      "orders.count": 3,
    }));
    const data = { ...counts("day", {}), rows };
    const filled = fillBuckets(
      { ...DAILY, dimensions: ["channel"] },
      within("2026-02-23", "2026-02-25"),
      data,
      { weekStart: "monday" },
    );
    expect(filled.rows.slice(rows.length).map((row) => row["channel"])).toEqual(values);
  });

  it("keeps nulls, numbers, and text distinct when filling by several dimensions", () => {
    const day = "orders.ordered_at.day";
    const dataset = { ...DAILY, dimensions: ["a", "b"] };
    const date = "2026-02-23T00:00:00.000";
    const combinations = [
      { a: null, b: "x" },
      { a: "null", b: "x" },
      { a: 1, b: "x" },
      { a: "1", b: "x" },
      { a: "1,x", b: "y" },
      { a: "1", b: "x,y" },
    ];
    const rows = combinations.map((pair) => ({ ...pair, [day]: date, "orders.count": 1 }));
    const data = { ...counts("day", {}), rows };
    const filled = fillBuckets(dataset, within("2026-02-23", "2026-02-25"), data, {
      weekStart: "monday",
    });
    expect(filled.rows).toEqual([
      ...rows,
      ...combinations.map((pair) => ({
        ...pair,
        [day]: "2026-02-24T00:00:00.000",
        "orders.count": 0,
      })),
    ]);
  });

  it("fills every Monday week a span touches, past both ends of the data", () => {
    const result = fillBuckets(WEEKLY, THREE_WEEKS, counts("week", { "2026-02-23": 3 }), {
      weekStart: "monday",
    });
    expect(result.rows).toEqual([
      { "orders.ordered_at.week": "2026-02-16T00:00:00.000", "orders.count": 0 },
      { "orders.ordered_at.week": "2026-02-23T00:00:00.000", "orders.count": 3 },
      { "orders.ordered_at.week": "2026-03-02T00:00:00.000", "orders.count": 0 },
      { "orders.ordered_at.week": "2026-03-09T00:00:00.000", "orders.count": 0 },
    ]);
    expect(result.columns).toEqual([timeColumn("week"), COUNT]);
  });

  it("stops an open end at the earliest or latest bucket Cube returned", () => {
    const data = counts("month", { "2026-03-01": 1, "2026-05-01": 2 });
    const after = fillBuckets(
      MONTHLY,
      { match: "in", spans: [{ start: "2026-02-10", end: null }] },
      data,
      { weekStart: "monday" },
    );
    expect(pairs(after, "month")).toEqual([
      ["2026-02-01", 0],
      ["2026-03-01", 1],
      ["2026-04-01", 0],
      ["2026-05-01", 2],
    ]);
    const before = fillBuckets(
      MONTHLY,
      { match: "in", spans: [{ start: null, end: "2026-07-01" }] },
      data,
      { weekStart: "monday" },
    );
    expect(pairs(before, "month")).toEqual([
      ["2026-03-01", 1],
      ["2026-04-01", 0],
      ["2026-05-01", 2],
      ["2026-06-01", 0],
    ]);
  });

  it("fills each span on its own, leaving the gap between them", () => {
    const dates: Resolved = {
      match: "in",
      spans: [
        { start: "2026-01-01", end: "2026-02-01" },
        { start: "2026-04-01", end: "2026-06-01" },
      ],
    };
    const result = fillBuckets(MONTHLY, dates, counts("month", { "2026-05-01": 4 }), {
      weekStart: "monday",
    });
    expect(pairs(result, "month")).toEqual([
      ["2026-01-01", 0],
      ["2026-04-01", 0],
      ["2026-05-01", 4],
    ]);
  });

  it("fills between the earliest and latest bucket when no input sets the dates", () => {
    const data = counts("month", { "2026-01-01": 1, "2026-03-01": 2 });
    expect(pairs(fillBuckets(MONTHLY, null, data, { weekStart: "monday" }), "month")).toEqual([
      ["2026-01-01", 1],
      ["2026-02-01", 0],
      ["2026-03-01", 2],
    ]);
    expect(fillBuckets(MONTHLY, null, counts("month", {}), { weekStart: "monday" }).rows).toEqual(
      [],
    );
  });

  it("fills each bucket for every value of another dimension, keeping Cube's order in a bucket", () => {
    const channel: Column = { name: "orders.channel", title: "Channel", type: "string" };
    const week = "orders.ordered_at.week";
    const data: QueryResult = {
      columns: [channel, timeColumn("week"), COUNT],
      rows: [
        { "orders.channel": "wholesale", [week]: "2026-02-23T00:00:00.000", "orders.count": 1 },
        { "orders.channel": "online", [week]: "2026-02-23T00:00:00.000", "orders.count": 2 },
        { "orders.channel": "online", [week]: "2026-03-02T00:00:00.000", "orders.count": 5 },
      ],
      truncated: false,
    };
    const dataset = { ...WEEKLY, dimensions: ["orders.channel"] };
    const dates = within("2026-02-23", "2026-03-16");
    expect(fillBuckets(dataset, dates, data, { weekStart: "monday" }).rows).toEqual([
      { "orders.channel": "wholesale", [week]: "2026-02-23T00:00:00.000", "orders.count": 1 },
      { "orders.channel": "online", [week]: "2026-02-23T00:00:00.000", "orders.count": 2 },
      { "orders.channel": "online", [week]: "2026-03-02T00:00:00.000", "orders.count": 5 },
      { "orders.channel": "wholesale", [week]: "2026-03-02T00:00:00.000", "orders.count": 0 },
      { "orders.channel": "wholesale", [week]: "2026-03-09T00:00:00.000", "orders.count": 0 },
      { "orders.channel": "online", [week]: "2026-03-09T00:00:00.000", "orders.count": 0 },
    ]);
    // With another dimension and no rows, there are no values to fill for.
    expect(
      fillBuckets(dataset, dates, { ...data, rows: [] }, { weekStart: "monday" }).rows,
    ).toEqual([]);
  });

  it("gives counts and sums 0 and every other measure null", () => {
    const aggTypes = ["count", "countDistinct", "countDistinctApprox", "sum", "avg", "max"];
    const measures = aggTypes.map((aggType): Column => ({
      name: `orders.${aggType}`,
      title: aggType,
      type: "number",
      aggType,
    }));
    const untyped: Column = { name: "orders.other", title: "Other", type: "number" };
    const data: QueryResult = {
      columns: [timeColumn("month"), ...measures, untyped],
      rows: [],
      truncated: false,
    };
    const dates = within("2026-01-01", "2026-02-01");
    expect(fillBuckets(MONTHLY, dates, data, { weekStart: "monday" }).rows).toEqual([
      {
        "orders.ordered_at.month": "2026-01-01T00:00:00.000",
        "orders.count": 0,
        "orders.countDistinct": 0,
        "orders.countDistinctApprox": 0,
        "orders.sum": 0,
        "orders.avg": null,
        "orders.max": null,
        "orders.other": null,
      },
    ]);
  });

  it.each<[string, CubeDataset, Resolved | null]>([
    ["an order", { ...WEEKLY, order: [["orders.count", "desc"]] }, THREE_WEEKS],
    ["a limit", { ...WEEKLY, limit: 10 }, THREE_WEEKS],
    ["dates left out", WEEKLY, { match: "not_in", spans: [{ start: "2026-02-22", end: null }] }],
    ["no granularity", { ...WEEKLY, timeDimension: { dimension: "orders.ordered_at" } }, null],
  ])("leaves Cube's rows alone for a dataset with %s", (_, dataset, dates) => {
    const data = counts("week", { "2026-03-09": 1, "2026-02-23": 3 });
    expect(fillBuckets(dataset, dates, data, { weekStart: "monday" })).toEqual(data);
  });

  it("leaves Cube's rows alone when Cube left rows out", () => {
    const data = { ...counts("week", { "2026-03-09": 1, "2026-02-23": 3 }), truncated: true };
    expect(fillBuckets(WEEKLY, THREE_WEEKS, data, { weekStart: "monday" })).toEqual(data);
  });

  it("leaves Cube's rows alone when filling would make more than 50,000 rows", () => {
    const byChannel: CubeDataset = { ...DAILY, dimensions: ["orders.channel"] };
    const day = "orders.ordered_at.day";
    const data: QueryResult = {
      columns: [
        { name: "orders.channel", title: "Channel", type: "string" },
        timeColumn("day"),
        COUNT,
      ],
      rows: ["online", "wholesale"].map((channel) => ({
        "orders.channel": channel,
        [day]: "2026-01-01T00:00:00.000",
        "orders.count": 1,
      })),
      truncated: false,
    };
    // About 27,000 days, for each of two channels.
    const dates = within("1952-01-01", "2026-01-02");
    expect(fillBuckets(byChannel, dates, data, { weekStart: "monday" })).toEqual(data);
    expect(
      fillBuckets(byChannel, within("2025-01-01", "2026-01-02"), data, { weekStart: "monday" })
        .rows,
    ).toHaveLength(2 * 366);
  });
});

describe("fillBuckets, for buckets shorter than a day", () => {
  const dataset = (granularity: "hour" | "minute_30"): CubeDataset => ({
    measures: ["orders.count"],
    timeDimension: { dimension: "orders.ordered_at", granularity, dateRange: "$range" },
  });
  /** Cube's rows for one count per bucket, keyed by each bucket's start to the minute. */
  const timed = (unit: string, counted: Record<string, number>): QueryResult => ({
    columns: [timeColumn(unit), COUNT],
    rows: Object.entries(counted).map(([minute, count]) => ({
      [`orders.ordered_at.${unit}`]: `${minute}:00.000`,
      "orders.count": count,
    })),
    truncated: false,
  });
  const starts = (result: QueryResult, unit: string): [string, unknown][] =>
    result.rows.map((row) => [
      String(row[`orders.ordered_at.${unit}`]).slice(0, 16),
      row["orders.count"],
    ]);
  const ONE_DAY = within("2026-11-14", "2026-11-15");

  it("adds every half hour of the day, in Cube's format", () => {
    const data = timed("minute_30", { "2026-11-14T13:30": 4 });
    const result = fillBuckets(dataset("minute_30"), ONE_DAY, data, { weekStart: "monday" });
    expect(result.rows).toHaveLength(48);
    expect(starts(result, "minute_30").slice(26, 29)).toEqual([
      ["2026-11-14T13:00", 0],
      ["2026-11-14T13:30", 4],
      ["2026-11-14T14:00", 0],
    ]);
    expect(result.rows[0]).toEqual({
      "orders.ordered_at.minute_30": "2026-11-14T00:00:00.000",
      "orders.count": 0,
    });
  });

  it("stops at the clock, so the rest of today isn't drawn as 0", () => {
    const data = timed("hour", { "2026-11-14T01:00": 2 });
    const result = fillBuckets(dataset("hour"), ONE_DAY, data, {
      weekStart: "monday",
      clock: "2026-11-14T03:20:00.000",
    });
    expect(starts(result, "hour")).toEqual([
      ["2026-11-14T00:00", 0],
      ["2026-11-14T01:00", 2],
      ["2026-11-14T02:00", 0],
      ["2026-11-14T03:00", 0],
    ]);
  });

  it("keeps a bucket Cube has after the clock", () => {
    const data = timed("hour", { "2026-11-14T05:00": 2 });
    const result = fillBuckets(dataset("hour"), ONE_DAY, data, {
      weekStart: "monday",
      clock: "2026-11-14T03:20:00.000",
    });
    expect(starts(result, "hour").at(-1)).toEqual(["2026-11-14T05:00", 2]);
    expect(result.rows).toHaveLength(6);
  });

  it("fills between Cube's first and last buckets without dates", () => {
    const data = timed("hour", { "2026-11-14T22:00": 1, "2026-11-15T01:00": 3 });
    expect(
      starts(fillBuckets(dataset("hour"), null, data, { weekStart: "monday" }), "hour"),
    ).toEqual([
      ["2026-11-14T22:00", 1],
      ["2026-11-14T23:00", 0],
      ["2026-11-15T00:00", 0],
      ["2026-11-15T01:00", 3],
    ]);
  });
});
