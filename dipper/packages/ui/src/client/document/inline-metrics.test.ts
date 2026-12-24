// Unit tests for inline live metric tokens (`{{metric:dataset:measure}}`), dataset planning,
// and governed value formatting.
import {
  formatMetricToken,
  inlineMetricDatasets,
  parseMetricToken,
  splitInlineMetricParts,
  type App,
  type DatasetResult,
} from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { LOADING, type Load } from "../data/load.ts";
import { planInlineMetric, resolveInlineMetric } from "./inline-metrics.ts";

describe("inline metric tokens", () => {
  it("parses and splits inline metric tokens cleanly", () => {
    const token = formatMetricToken("metric_sales_net_revenue", "sales.net_revenue");
    expect(token).toBe("{{metric:metric_sales_net_revenue:sales.net_revenue}}");
    expect(parseMetricToken(token)).toEqual({
      token,
      dataset: "metric_sales_net_revenue",
      measure: "sales.net_revenue",
    });
    expect(parseMetricToken("not-a-token")).toBeUndefined();

    const parts = splitInlineMetricParts(`Revenue hit ${token} in March.`);
    expect(parts).toEqual([
      { kind: "text", value: "Revenue hit " },
      {
        kind: "metric",
        ref: { token, dataset: "metric_sales_net_revenue", measure: "sales.net_revenue" },
      },
      { kind: "text", value: " in March." },
    ]);
  });

  it("extracts distinct dataset names across prose, list, and component aside blocks", () => {
    const names = inlineMetricDatasets([
      { id: "b1", type: "text", text: "Rev {{metric:m_rev:sales.net_revenue}}" },
      { id: "b2", type: "bullet", text: "Orders {{metric:m_orders:orders.count}}" },
      { id: "b3", type: "divider" },
      {
        id: "b4",
        type: "component",
        component: { id: "c1", type: "kpi", dataset: "m_rev", field: "sales.net_revenue" },
        aside: "Again {{metric:m_rev:sales.net_revenue}}",
      },
    ]);
    expect(names).toEqual(["m_rev", "m_orders"]);
  });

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

  it("formats loaded currency values, loading placeholders, and restricted access", () => {
    const ref = {
      token: "{{metric:m_rev:sales.net_revenue}}",
      dataset: "m_rev",
      measure: "sales.net_revenue",
    };
    const loadingMap = new Map<string, Load<DatasetResult>>([["m_rev", LOADING]]);
    expect(resolveInlineMetric(ref, loadingMap)).toMatchObject({ text: "…", state: "loading" });

    const loadedMap = new Map<string, Load<DatasetResult>>([
      [
        "m_rev",
        {
          state: "loaded",
          value: {
            columns: [
              {
                name: "sales.net_revenue",
                title: "Net revenue",
                type: "number",
                format: "currency",
              },
            ],
            current: { dates: null, rows: [{ "sales.net_revenue": 1080000 }], truncated: false },
            comparison: null,
            note: null,
          },
        },
      ],
    ]);
    expect(resolveInlineMetric(ref, loadedMap)).toEqual({
      text: "$1,080,000",
      label: "Net revenue",
      dates: undefined,
      title: "Live metric · Net revenue (sales.net_revenue)",
      state: "loaded",
    });

    const restrictedMap = new Map<string, Load<DatasetResult>>([
      [
        "m_rev",
        {
          state: "failed",
          message: "No access to sales.net_revenue.",
          code: "forbidden",
          retry: () => undefined,
        },
      ],
    ]);
    expect(resolveInlineMetric(ref, restrictedMap)).toMatchObject({
      text: "Restricted",
      state: "restricted",
    });
  });
});
