import { describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
import { findDataset } from "./run-find.ts";

const appWith = (datasets?: App["datasets"]): App => ({
  id: "sales-overview",
  title: "Sales overview",
  layout: [],
  ...(datasets === undefined ? {} : { datasets }),
});

describe("findDataset", () => {
  it("returns the matching dataset", () => {
    const target = { measures: ["orders.count"] };
    expect(findDataset(appWith({ totals: target }), "totals")).toBe(target);
  });

  it("lists valid dataset names when the requested dataset is missing", () => {
    const app = appWith({
      revenue_by_day: { measures: ["sales.net_revenue"] },
      orders_total: { measures: ["orders.count"] },
    });
    expect(() => findDataset(app, "missing")).toThrow(
      "App sales-overview has no dataset missing. Valid datasets: orders_total, revenue_by_day.",
    );
  });

  it("notes when the app has no datasets", () => {
    expect(() => findDataset(appWith(), "missing")).toThrow(
      "App sales-overview has no dataset missing. It has no datasets.",
    );
  });
});
