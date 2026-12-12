import {
  resolveDriverTree,
  type App,
  type DatasetResult,
  type DriverDatasetState,
  type DriverTreeComponent,
} from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { buildDriverNodeSelections } from "./node-selection.ts";

const REV = "sales.net_revenue";
const GROSS = "sales.gross_sales";
const REFUNDS = "sales.refunds";

function readyState(
  field: string,
  current: number,
  previous?: number,
  dates: DatasetResult["current"]["dates"] = {
    match: "in",
    periods: [{ first: "2026-11-01", last: "2026-11-28" }],
  },
): DriverDatasetState {
  return {
    status: "ready",
    result: {
      columns: [{ name: field, title: field, type: "number", format: "currency" }],
      current: { dates, rows: [{ [field]: current }], truncated: false },
      comparison:
        previous === undefined
          ? null
          : {
              compare: "previous_period",
              dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
              rows: [{ [field]: previous }],
              truncated: false,
            },
      note: null,
    },
  };
}

function makeApp(): { readonly app: App; readonly tree: DriverTreeComponent } {
  const tree: DriverTreeComponent = {
    id: "rev_tree",
    type: "driver_tree",
    root: {
      id: "net_rev",
      label: "Net revenue",
      dataset: "rev",
      field: REV,
      relation: "sum",
      children: [
        {
          id: "net_sales",
          label: "Net sales",
          dataset: "net_sales",
          field: REV,
          relation: "signed_sum",
          children: [
            {
              id: "gross_web",
              label: "Gross sales",
              subtitle: "Channel = web",
              dataset: "gross_web",
              field: GROSS,
              sign: "add",
            },
            {
              id: "refunds",
              label: "Refunds",
              dataset: "refunds",
              field: REFUNDS,
              sign: "subtract",
            },
            {
              id: "restricted_node",
              label: "Margin",
              dataset: "restricted_ds",
              field: REV,
            },
            {
              id: "bound_node",
              label: "Bound filter node",
              dataset: "bound_ds",
              field: REV,
            },
            {
              id: "derived_node",
              label: "Custom SQL node",
              dataset: "derived_ds",
              field: REV,
            },
          ],
        },
      ],
    },
  };
  const app: App = {
    id: "revenue-tree",
    title: "Revenue Tree",
    datasets: {
      rev: {
        measures: [REV],
        timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
        compare: true,
      },
      net_sales: {
        measures: [REV],
        timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
        compare: true,
      },
      gross_web: {
        measures: [GROSS],
        timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
        filters: [{ member: "sales.sales_channel", operator: "equals", values: ["web"] }],
        compare: true,
      },
      refunds: {
        measures: [REFUNDS],
        timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
        compare: true,
      },
      restricted_ds: {
        measures: [REV],
        timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
      },
      bound_ds: {
        measures: [REV],
        filters: [{ member: "sales.happened_at", operator: "gte", values: ["$range.start"] }],
      },
      derived_ds: {
        source: "derived",
        sql: "SELECT 1 AS rev",
      },
    },
    layout: { fill: tree },
  };
  return { app, tree };
}

describe("buildDriverNodeSelections", () => {
  it("builds frozen structural node selections with ancestor paths, parent relation, dates, and inputs", () => {
    const { app, tree } = makeApp();
    const datasetStates = new Map<string, DriverDatasetState>([
      ["rev", readyState(REV, 150_000, 130_000)],
      ["net_sales", readyState(REV, 140_000, 120_000)],
      ["gross_web", readyState(GROSS, 110_000, 100_000)],
      ["refunds", readyState(REFUNDS, 5_000, 4_000)],
      ["restricted_ds", { status: "error", message: "Restricted", code: "restricted" }],
      ["bound_ds", readyState(REV, 10_000)],
      ["derived_ds", readyState(REV, 2_000, undefined, null)],
    ]);
    const expandedIds = new Set(["net_rev", "net_sales"]);
    const resolved = resolveDriverTree(tree.root, datasetStates, expandedIds);
    const inputs = { range: { operator: "between", start: "2026-11-01", end: "2026-11-28" } };

    const selections = buildDriverNodeSelections({
      app,
      componentId: "rev_tree",
      inputs,
      root: resolved,
      datasetStates,
    });

    const rootSelection = selections.get("net_rev");
    expect(rootSelection).toEqual({
      label: "Net revenue · Nov 1 – 28, 2026",
      app: "revenue-tree",
      component: "rev_tree",
      nodeId: "net_rev",
      nodePath: ["Net revenue"],
      dataset: "rev",
      metric: REV,
      dateMember: "sales.happened_at",
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      comparisonDates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
      inputs,
    });

    const childSelection = selections.get("gross_web");
    expect(childSelection).toEqual({
      label: "Gross sales · Channel = web · Nov 1 – 28, 2026",
      app: "revenue-tree",
      component: "rev_tree",
      nodeId: "gross_web",
      nodePath: ["Net revenue", "Net sales", "Gross sales"],
      dataset: "gross_web",
      metric: GROSS,
      subtitle: "Channel = web",
      parent: { id: "net_sales", label: "Net sales", relation: "signed_sum", sign: "add" },
      dateMember: "sales.happened_at",
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      comparisonDates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
      inputs,
    });

    const subtractSelection = selections.get("refunds");
    expect(subtractSelection?.parent).toEqual({
      id: "net_sales",
      label: "Net sales",
      relation: "signed_sum",
      sign: "subtract",
    });

    // Supports derived datasets cleanly without dateMember.
    const derivedSelection = selections.get("derived_node");
    expect(derivedSelection).toMatchObject({
      nodeId: "derived_node",
      dataset: "derived_ds",
      dates: null,
    });
    expect(derivedSelection).not.toHaveProperty("dateMember");

    // Excludes synthetic Other nodes, restricted/error nodes, and bound date-ref Cube datasets.
    expect(selections.has("net_sales__other")).toBe(false);
    expect(selections.has("restricted_node")).toBe(false);
    expect(selections.has("bound_node")).toBe(false);

    // Never leaks computed figures in the selection metadata.
    for (const value of selections.values()) {
      expect(value).not.toHaveProperty("current");
      expect(value).not.toHaveProperty("value");
      expect(value).not.toHaveProperty("delta");
      expect(value).not.toHaveProperty("pctChange");
    }
  });
});
