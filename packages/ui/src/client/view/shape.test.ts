import type { Column, QueryResult } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { shapeOf } from "./shape.ts";

const week: Column = { name: "orders.ordered_at.week", title: "Orders Ordered at", type: "time" };
const orderedAt: Column = { name: "orders.ordered_at", title: "Orders Ordered at", type: "time" };
const revenue: Column = { name: "orders.net_revenue", title: "Orders Net Revenue", type: "number" };
const count: Column = { name: "orders.count", title: "Orders Count", type: "number" };
const region: Column = { name: "stores.region", title: "Stores Region", type: "string" };
const channel: Column = { name: "orders.channel", title: "Orders Channel", type: "string" };

/** A result with these columns and two rows, or the rows given. */
function result(columns: Column[], rows: QueryResult["rows"] = [{}, {}]): QueryResult {
  return { columns, rows, truncated: false };
}

describe("shapeOf", () => {
  it("draws measures over a date with a granularity as a line", () => {
    expect(shapeOf(result([week, revenue]))).toBe("line");
    expect(shapeOf(result([week, revenue, count]))).toBe("line");
  });

  it("draws a single number as a KPI", () => {
    expect(shapeOf(result([revenue], [{ [revenue.name]: 12 }]))).toBe("kpi");
  });

  it("draws measures by one category as bars", () => {
    expect(shapeOf(result([region, revenue]))).toBe("bar");
    expect(shapeOf(result([region, revenue, count]))).toBe("bar");
  });

  it("draws anything else as a table", () => {
    expect(shapeOf(result([region, channel, revenue]))).toBe("table");
    expect(shapeOf(result([region]))).toBe("table");
    expect(shapeOf(result([revenue, count], [{}]))).toBe("table");
    expect(shapeOf(result([revenue]))).toBe("table");
  });

  it("draws a date with no granularity as a table, since its values aren't buckets", () => {
    expect(shapeOf(result([orderedAt, revenue]))).toBe("table");
  });

  it("draws no rows as a table", () => {
    expect(shapeOf(result([week, revenue], []))).toBe("table");
  });
});
