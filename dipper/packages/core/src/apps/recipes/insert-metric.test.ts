import type { App } from "@dipper/contracts";
import { describe, expect, it } from "bun:test";
import { planInlineMetric } from "./insert-metric.ts";

describe("planInlineMetric", () => {
  it("plans a new date input and Cube dataset, then reuses them on subsequent inserts", () => {
    const blank: App = {
      id: "doc",
      title: "Doc",
      document: { blocks: [{ id: "b1", type: "text", text: "" }] },
      layout: [],
    };
    const first = planInlineMetric(blank, { name: "sales.net_revenue", date: "sales.happened_at" });
    expect(first.ops.map((op) => op.op)).toEqual(["input.add", "dataset.add"]);
    expect(first.dataset).toBe("metric_sales_net_revenue");

    const withDate: App = {
      ...blank,
      inputs: {
        dates: {
          type: "date_range",
          label: "Dates",
          default: { operator: "in_last", count: 1, unit: "month", completed: true },
        },
      },
      datasets: {
        metric_sales_net_revenue: {
          measures: ["sales.net_revenue"],
          timeDimension: { dimension: "sales.happened_at", dateRange: "$dates" },
        },
      },
    };
    const reused = planInlineMetric(withDate, {
      name: "sales.net_revenue",
      date: "sales.happened_at",
    });
    expect(reused.ops).toEqual([]);
    expect(reused.dataset).toBe("metric_sales_net_revenue");
  });
});
