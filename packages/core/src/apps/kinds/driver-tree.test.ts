import { describe, expect, it } from "vitest";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { checkApp } from "../check.ts";
import { driverTreeProblems } from "../driver-tree-bindings.ts";
import {
  type DatasetResult,
  allDriverExpandableIds,
  defaultDriverExpandedIds,
  driverTree,
  driverTreeDatasets,
  MAX_TREE_NODES,
  walkDriverNodes,
  type DriverNode,
  type DriverTreeComponent,
} from "@dipper/contracts";
import {
  rankDriverImpactsByField,
  reconcilingLeafImpacts,
  resolveDriverTree,
  type DriverDatasetState,
} from "./driver-tree-math.ts";

const REVENUE_TREE: DriverTreeComponent = {
  id: "revenue_tree",
  type: "driver_tree",
  title: "Net revenue decomposition",
  root: {
    id: "net_rev",
    label: "Net revenue",
    dataset: "totals",
    field: "orders.net_revenue",
    relation: "sum",
    sparkline: true,
    children: [
      {
        id: "online",
        label: "Online",
        subtitle: "Channel = online",
        dataset: "online",
        field: "orders.net_revenue",
        collapsed: true,
        children: [
          {
            id: "online_orders",
            label: "Orders",
            dataset: "online_orders",
            field: "orders.count",
          },
        ],
      },
      {
        id: "retail",
        label: "Retail",
        subtitle: "Channel = retail",
        dataset: "retail",
        field: "orders.net_revenue",
      },
    ],
  },
};

function makeResult(
  field: string,
  current: number | null,
  previous?: number | null,
  format: "currency" | "number" | "percent" = "currency",
): DatasetResult {
  const column = { name: field, title: field, type: "number" as const, format };
  return {
    columns: [column],
    current: {
      dates: null,
      rows: current === null ? [] : [{ [field]: current }],
      truncated: false,
    },
    comparison:
      previous === undefined
        ? null
        : {
            compare: "previous_period",
            dates: { match: "in", periods: [] },
            rows: previous === null ? [] : [{ [field]: previous }],
            truncated: false,
          },
    note: null,
  };
}

function readyState(
  field: string,
  current: number | null,
  previous?: number | null,
  format: "currency" | "number" | "percent" = "currency",
): DriverDatasetState {
  return { status: "ready", result: makeResult(field, current, previous, format) };
}

describe("driver_tree schema and tree validation", () => {
  it("accepts trees up to 6 levels deep and rejects a 7th level", () => {
    const leaf = (id: string): DriverNode => ({ id, dataset: "totals", field: "orders.count" });
    const wrap = (id: string, child: DriverNode): DriverNode => ({
      id,
      dataset: "totals",
      field: "orders.count",
      children: [child],
    });
    const sixLevels = wrap("l1", wrap("l2", wrap("l3", wrap("l4", wrap("l5", leaf("l6"))))));
    expect(Value.Check(driverTree.schema, { id: "t", type: "driver_tree", root: sixLevels })).toBe(
      true,
    );
    const sevenLevels = wrap("l0", sixLevels);
    expect(
      Value.Check(driverTree.schema, { id: "t", type: "driver_tree", root: sevenLevels }),
    ).toBe(false);
  });

  it("checks tree invariants via checkApp", () => {
    const baseYaml = (rootBody: string, extraDatasets = ""): unknown =>
      parse(`
id: rev-tree
title: Revenue Tree
datasets:
  totals: { measures: [orders.net_revenue, orders.count], dimensions: [orders.channel] }
  online: { measures: [orders.net_revenue] }
  retail: { measures: [orders.net_revenue] }
  online_orders: { measures: [orders.count] }
  ${extraDatasets}
layout:
  fill:
    id: tree
    type: driver_tree
    root:
${rootBody}
`);

    const valid = checkApp(
      baseYaml(`      id: net_rev
      dataset: totals
      field: orders.net_revenue
      children:
        - { id: online, dataset: online, field: orders.net_revenue }
        - { id: retail, dataset: retail, field: orders.net_revenue }`),
      "monday",
    );
    expect(valid).toMatchObject({ ok: true });

    const dupIds = checkApp(
      baseYaml(`      id: dup
      dataset: totals
      field: orders.net_revenue
      children:
        - { id: dup, dataset: online, field: orders.net_revenue }`),
      "monday",
    );
    expect(dupIds.ok ? [] : dupIds.problems).toContain("tree has duplicate node id dup.");

    const leafRelation = checkApp(
      baseYaml(`      id: root
      dataset: totals
      field: orders.net_revenue
      relation: sum`),
      "monday",
    );
    expect(leafRelation.ok ? [] : leafRelation.problems).toContain(
      "tree's node root sets relation sum, which only branch nodes with children take.",
    );

    const badProduct = checkApp(
      baseYaml(`      id: root
      dataset: totals
      field: orders.net_revenue
      relation: product
      children:
        - { id: only_one, dataset: online, field: orders.net_revenue }`),
      "monday",
    );
    expect(badProduct.ok ? [] : badProduct.problems).toContain(
      "tree's node root has relation product, which requires 2 children (found 1).",
    );

    const badSign = checkApp(
      baseYaml(`      id: root
      dataset: totals
      field: orders.net_revenue
      relation: sum
      children:
        - { id: online, dataset: online, field: orders.net_revenue, sign: subtract }`),
      "monday",
    );
    expect(badSign.ok ? [] : badSign.problems).toContain(
      "tree's node online sets sign, which is only allowed directly under a signed_sum branch.",
    );

    const missingDataset = checkApp(
      baseYaml(`      id: root
      dataset: nope
      field: orders.net_revenue`),
      "monday",
    );
    expect(missingDataset.ok ? [] : missingDataset.problems).toContain(
      "tree's node root reads dataset nope, which the app doesn't declare.",
    );

    const wrongFieldKind = checkApp(
      baseYaml(`      id: root
      dataset: totals
      field: orders.channel`),
      "monday",
    );
    expect(wrongFieldKind.ok ? [] : wrongFieldKind.problems).toContain(
      "tree's node root shows orders.channel, which is a dimension in dataset totals; driver tree nodes need a measure.",
    );
  });

  it("reports a problem when a driver tree dataset reads a comparing date input without compare: true", () => {
    const treeYaml = (opts: {
      readonly inputCompare?: boolean;
      readonly datasetCompare?: boolean;
      readonly derived?: boolean;
      readonly derivedCompare?: boolean;
    }): unknown =>
      parse(`
id: rev-tree
title: Revenue Tree
inputs:
  range:
    type: date_range
    label: Dates
    default: { operator: in_last, count: 30, unit: day${opts.inputCompare === true ? ", compare: previous_period" : ""} }
datasets:
  revenue:
    measures: [orders.net_revenue, orders.gross_sales]
    timeDimension: { dimension: orders.created_at, dateRange: $range }${opts.datasetCompare === true ? "\n    compare: true" : ""}${
      opts.derived === true
        ? `\n  derived_rev:\n    source: derived\n    sql: SELECT * FROM revenue${opts.derivedCompare === true ? "\n    compare: true" : ""}`
        : ""
    }
layout:
  fill:
    id: rev_tree
    type: driver_tree
    root:
      id: net_rev
      dataset: ${opts.derived === true ? "derived_rev" : "revenue"}
      field: orders.net_revenue
      children:
        - { id: gross, dataset: ${opts.derived === true ? "derived_rev" : "revenue"}, field: orders.gross_sales }
`);

    const missing = checkApp(treeYaml({ inputCompare: true }), "monday");
    expect(missing.ok).toBe(false);
    expect(missing.ok ? [] : missing.problems).toEqual([
      "rev_tree reads dataset revenue under date input range, which compares periods, but dataset revenue lacks compare: true. Add compare: true to revenue, or remove compare from range.",
    ]);

    const fixed = checkApp(treeYaml({ inputCompare: true, datasetCompare: true }), "monday");
    expect(fixed).toMatchObject({ ok: true });

    const noInputCompare = checkApp(treeYaml({ inputCompare: false }), "monday");
    expect(noInputCompare).toMatchObject({ ok: true });

    const derivedMissing = checkApp(treeYaml({ inputCompare: true, derived: true }), "monday");
    expect(derivedMissing.ok ? [] : derivedMissing.problems).toEqual([
      "rev_tree reads dataset derived_rev under date input range, which compares periods, but dataset derived_rev lacks compare: true. Add compare: true to derived_rev, or remove compare from range.",
    ]);

    const derivedFixed = checkApp(
      treeYaml({ inputCompare: true, derived: true, derivedCompare: true }),
      "monday",
    );
    expect(derivedFixed).toMatchObject({ ok: true });

    const upstreamFixed = checkApp(
      treeYaml({ inputCompare: true, derived: true, datasetCompare: true }),
      "monday",
    );
    expect(upstreamFixed).toMatchObject({ ok: true });
  });

  it("refuses trees exceeding 80 nodes", () => {
    const children = Array.from({ length: MAX_TREE_NODES }, (_, index) => ({
      id: `n_${String(index)}`,
      dataset: "totals",
      field: "orders.count",
    }));
    const oversized: DriverTreeComponent = {
      id: "big",
      type: "driver_tree",
      root: { id: "root", dataset: "totals", field: "orders.count", children },
    };
    const problems = driverTreeProblems(oversized, { totals: { measures: ["orders.count"] } });
    expect(problems).toContain(
      `big has ${String(MAX_TREE_NODES + 1)} nodes, and supports at most ${String(MAX_TREE_NODES)}.`,
    );
  });

  it("tracks collapsed datasets lazily and collects all expandable ids", () => {
    const walked = walkDriverNodes(REVENUE_TREE.root);
    expect(walked.map(({ id, depth }) => `${id}:${String(depth)}`)).toEqual([
      "net_rev:0",
      "online:1",
      "online_orders:2",
      "retail:1",
    ]);

    const defaultExpanded = defaultDriverExpandedIds(REVENUE_TREE.root);
    expect([...defaultExpanded]).toEqual(["net_rev"]);
    expect(driverTreeDatasets(REVENUE_TREE, defaultExpanded)).toEqual([
      "totals",
      "online",
      "retail",
    ]);
    expect(driverTreeDatasets(REVENUE_TREE)).toEqual([
      "totals",
      "online",
      "online_orders",
      "retail",
    ]);
    expect([...allDriverExpandableIds(REVENUE_TREE.root)]).toEqual(["net_rev", "online"]);
  });
});

function childAt(node: { readonly children: readonly unknown[] }, index: number) {
  const item = node.children[index];
  expect(item).toBeDefined();
  return item;
}

describe("resolveDriverTree variance math and reconciliation", () => {
  it("expands a nested branch without changing its children's order or path-based IDs", () => {
    const metric = { dataset: "sales", field: "m.sales" };
    const root: DriverNode = {
      ...metric,
      children: [
        { ...metric, label: "Online" },
        {
          ...metric,
          label: "Retail",
          children: [
            { ...metric, label: "West" },
            { ...metric, label: "East" },
          ],
        },
      ],
    };
    const states = new Map([["sales", readyState("m.sales", 0, 0)]]);
    const closed = resolveDriverTree(root, states, new Set(["root"]));
    expect(closed.children[1]).toMatchObject({ id: "node_1", children: [] });

    const open = resolveDriverTree(root, states, new Set(["root", "node_1"]));
    expect(
      open.children[1]?.children.map(({ node, id, depth }) => [node.label, id, depth]),
    ).toEqual([
      ["West", "node_1_0", 2],
      ["East", "node_1_1", 2],
    ]);
  });

  it("reconciles exact sums and creates synthetic Other when residual is within 5%", () => {
    const root: DriverNode = {
      id: "rev",
      label: "Revenue",
      format: { decimals: 2 },
      dataset: "rev",
      field: "m.rev",
      relation: "sum",
      children: [
        { id: "a", label: "Paid", dataset: "a", field: "m.rev" },
        { id: "b", label: "Organic", dataset: "b", field: "m.rev" },
      ],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["rev", readyState("m.rev", 102, 90)],
        ["a", readyState("m.rev", 60, 50)],
        ["b", readyState("m.rev", 40, 40)],
      ]),
      new Set(["rev"]),
      { style: "currency", decimals: 0 },
    );

    expect(resolved.reconciliation).toMatchObject({ status: "adjusted" });
    expect(resolved.children).toHaveLength(3);
    expect(childAt(resolved, 2)).toMatchObject({
      isSynthetic: true,
      node: { label: "Other (unattributed)" },
      current: 2,
      prior: 0,
      delta: 2,
      column: { format: "currency" },
      format: { style: "currency", decimals: 2 },
      attribution: { sentiment: "neutral" },
    });
    expect(resolved.children[0]).toMatchObject({
      isPrimaryDriver: true,
      attribution: { delta: 10, operator: "+" },
    });
    expect(resolved.children[0]?.attribution?.pp).toBeCloseTo(10 / 90, 6);
  });

  it("flags large mismatches as unreconciled without inventing attribution", () => {
    const root: DriverNode = {
      id: "rev",
      dataset: "rev",
      field: "m.rev",
      relation: "sum",
      children: [{ id: "a", dataset: "a", field: "m.rev" }],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["rev", readyState("m.rev", 100, 80)],
        ["a", readyState("m.rev", 60, 50)],
      ]),
      new Set(["rev"]),
    );
    expect(resolved.reconciliation).toMatchObject({
      status: "unreconciled",
      residualCurrent: 40,
    });
    expect(resolved.children).toHaveLength(1);
  });

  it("computes signed_sum contributions with subtracted drivers flipping bad/good", () => {
    const root: DriverNode = {
      id: "net",
      dataset: "net",
      field: "m.net",
      relation: "signed_sum",
      direction: "up_is_good",
      children: [
        { id: "gross", dataset: "gross", field: "m.gross", sign: "add" },
        { id: "refunds", dataset: "refunds", field: "m.refunds", sign: "subtract" },
      ],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["net", readyState("m.net", 95, 90)],
        ["gross", readyState("m.gross", 110, 100)],
        ["refunds", readyState("m.refunds", 15, 10)],
      ]),
      new Set(["net"]),
    );

    expect(resolved.reconciliation).toMatchObject({ status: "reconciled" });
    expect(resolved.children[0]).toMatchObject({
      attribution: { operator: "+", delta: 10, sentiment: "good" },
    });
    expect(resolved.children[1]).toMatchObject({
      attribution: { operator: "-", delta: -5, sentiment: "bad" },
    });
  });

  it("computes midpoint product attribution summing exactly to parent delta", () => {
    const root: DriverNode = {
      id: "rev",
      dataset: "rev",
      field: "m.rev",
      relation: "product",
      children: [
        { id: "orders", dataset: "orders", field: "m.orders", direction: "up_is_good" },
        { id: "aov", dataset: "aov", field: "m.aov", direction: "up_is_good" },
      ],
    };
    // Prior: 100 * 50 = 5000; Current: 120 * 55 = 6600; Parent delta = +1600
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["rev", readyState("m.rev", 6600, 5000)],
        ["orders", readyState("m.orders", 120, 100, "number")],
        ["aov", readyState("m.aov", 55, 50)],
      ]),
      new Set(["rev"]),
    );

    expect(resolved.reconciliation).toMatchObject({ status: "reconciled" });
    const [orders, aov] = resolved.children;
    const ordersDelta = orders?.attribution?.delta ?? 0;
    const aovDelta = aov?.attribution?.delta ?? 0;
    expect(orders?.attribution).toMatchObject({ operator: "×" });
    expect(ordersDelta).toBeCloseTo(1050, 6);
    expect(aovDelta).toBeCloseTo(550, 6);
    expect(ordersDelta + aovDelta).toBeCloseTo(1600, 6);
  });

  it("computes quotient attribution with denominator impact flipping inverse sign", () => {
    const root: DriverNode = {
      id: "aov",
      dataset: "aov",
      field: "m.aov",
      relation: "quotient",
      children: [
        { id: "rev", dataset: "rev", field: "m.rev" },
        { id: "orders", dataset: "orders", field: "m.orders" },
      ],
    };
    // Prior: 5000 / 100 = 50; Current: 6600 / 110 = 60; Parent delta = +10
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["aov", readyState("m.aov", 60, 50)],
        ["rev", readyState("m.rev", 6600, 5000)],
        ["orders", readyState("m.orders", 110, 100, "number")],
      ]),
      new Set(["aov"]),
    );

    expect(resolved.reconciliation).toMatchObject({ status: "reconciled" });
    const [rev, orders] = resolved.children;
    const revDelta = rev?.attribution?.delta ?? 0;
    const ordersDelta = orders?.attribution?.delta ?? 0;
    expect(rev?.attribution).toMatchObject({ mode: "pp", sentiment: "good" });
    expect(orders?.attribution).toMatchObject({ operator: "÷", sentiment: "bad" });
    expect(revDelta + ordersDelta).toBeCloseTo(10, 6);
  });

  it("handles directional breakdowns, no-comparison shares, and isolated node errors", () => {
    const root: DriverNode = {
      id: "rev",
      dataset: "rev",
      field: "m.rev",
      relation: "sum",
      children: [
        { id: "a", dataset: "a", field: "m.rev" },
        { id: "b", dataset: "b", field: "m.rev" },
      ],
    };

    const noCompare = resolveDriverTree(
      root,
      new Map([
        ["rev", readyState("m.rev", 100)],
        ["a", readyState("m.rev", 70)],
        ["b", readyState("m.rev", 30)],
      ]),
      new Set(["rev"]),
    );
    expect(noCompare.reconciliation).toMatchObject({ status: "no_compare" });
    expect(noCompare.children[0]?.attribution).toMatchObject({ mode: "share" });
    expect(noCompare.children[0]?.attribution?.shareOfParent).toBeCloseTo(0.7, 6);

    const partialError = resolveDriverTree(
      { ...root, relation: "directional" },
      new Map<string, DriverDatasetState>([
        ["rev", readyState("m.rev", 100, 80)],
        ["a", readyState("m.rev", 70, 50)],
        ["b", { status: "error", message: "Access denied", code: "restricted" }],
      ]),
      new Set(["rev"]),
    );
    expect(partialError.children[0]?.attribution).toMatchObject({ mode: "directional", delta: 20 });
    expect(partialError.children[1]).toMatchObject({
      status: "error",
      errorMessage: "Access denied",
      errorCode: "restricted",
    });
  });

  it("estimates parent-unit LMDI contributions for 2-factor directional approx products", () => {
    const root: DriverNode = {
      id: "rev_ex_ship",
      dataset: "rev_ex_ship",
      field: "m.rev_ex_ship",
      relation: "directional",
      children: [
        { id: "units_per_order", dataset: "units", field: "m.units_per_order" },
        { id: "price_per_unit", dataset: "price", field: "m.price_per_unit" },
      ],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["rev_ex_ship", readyState("m.rev_ex_ship", 229.06, 253.78, "currency")],
        ["units", readyState("m.units_per_order", 1.5, 1.505, "number")],
        ["price", readyState("m.price_per_unit", 154, 170.5, "currency")],
      ]),
      new Set(["rev_ex_ship"]),
    );
    const [units, price] = resolved.children;
    expect(units?.attribution).toMatchObject({
      mode: "directional",
      operator: "~",
      isEstimated: true,
      sentiment: "bad",
    });
    expect(price?.attribution).toMatchObject({
      mode: "directional",
      operator: "~",
      isEstimated: true,
      sentiment: "bad",
    });
    expect(units?.attribution?.delta).toBeCloseTo(-0.802, 2);
    expect(price?.attribution?.delta).toBeCloseTo(-24.549, 2);
    expect(price?.isPrimaryDriver).toBe(true);
  });

  it("estimates LMDI contributions for 3-factor directional approx products", () => {
    const root: DriverNode = {
      id: "net_rev",
      dataset: "net_rev",
      field: "m.net_rev",
      relation: "directional",
      children: [
        { id: "sessions", dataset: "sessions", field: "m.sessions" },
        { id: "cvr", dataset: "cvr", field: "m.cvr" },
        { id: "aov", dataset: "aov", field: "m.aov" },
      ],
    };
    // Prior: 1000 * 0.02 * 50 = 1000; Current: 1200 * 0.025 * 55 = 1650 (actual parent 1600 -> approx)
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["net_rev", readyState("m.net_rev", 1600, 1000, "currency")],
        ["sessions", readyState("m.sessions", 1200, 1000, "number")],
        ["cvr", readyState("m.cvr", 0.025, 0.02, "percent")],
        ["aov", readyState("m.aov", 55, 50, "currency")],
      ]),
      new Set(["net_rev"]),
    );
    const deltas = resolved.children.map((c) => c.attribution?.delta ?? 0);
    expect(resolved.children.every((c) => c.attribution?.isEstimated === true)).toBe(true);
    expect(deltas[0]).toBeGreaterThan(200);
    expect(deltas[1]).toBeGreaterThan(250);
    expect(deltas[2]).toBeGreaterThan(100);
  });

  it("estimates LMDI contributions for directional approx quotients with inverse denominator", () => {
    const root: DriverNode = {
      id: "aov",
      dataset: "aov",
      field: "m.aov",
      relation: "directional",
      children: [
        { id: "gross", dataset: "gross", field: "m.gross" },
        { id: "orders", dataset: "orders", field: "m.orders" },
      ],
    };
    // Prior: 5000 / 100 = 50; Current: 6600 / 110 = 60 (actual parent 58 -> approx quotient)
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["aov", readyState("m.aov", 58, 50, "currency")],
        ["gross", readyState("m.gross", 6600, 5000, "currency")],
        ["orders", readyState("m.orders", 110, 100, "number")],
      ]),
      new Set(["aov"]),
    );
    const [gross, orders] = resolved.children;
    expect(gross?.attribution).toMatchObject({ isEstimated: true, sentiment: "good" });
    expect(orders?.attribution).toMatchObject({ isEstimated: true, sentiment: "bad" });
    expect(gross?.attribution?.delta).toBeGreaterThan(0);
    expect(orders?.attribution?.delta).toBeLessThan(0);
  });

  it("does not misclassify same-field ratio splits near 1 as directional products", () => {
    const root: DriverNode = {
      id: "units",
      dataset: "units",
      field: "m.units_per_order",
      relation: "directional",
      children: [
        { id: "web", dataset: "web", field: "m.units_per_order" },
        { id: "pos", dataset: "pos", field: "m.units_per_order" },
      ],
    };
    // 1.52 * 1.05 = 1.596 which is close to 1.50, but all nodes share m.units_per_order
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["units", readyState("m.units_per_order", 1.5, 1.48, "number")],
        ["web", readyState("m.units_per_order", 1.52, 1.45, "number")],
        ["pos", readyState("m.units_per_order", 1.05, 1.1, "number")],
      ]),
      new Set(["units"]),
    );
    expect(resolved.children[0]?.attribution?.isEstimated).toBeUndefined();
    expect(resolved.children[0]?.attribution?.delta).toBeCloseTo(0.07, 6);
    expect(resolved.children[1]?.attribution?.isEstimated).toBeUndefined();
    expect(resolved.children[1]?.attribution?.delta).toBeCloseTo(-0.05, 6);
  });

  it("estimates proportional parent-unit contributions for different-unit directional drivers", () => {
    const root: DriverNode = {
      id: "rev",
      dataset: "rev",
      field: "m.rev",
      relation: "directional",
      direction: "up_is_good",
      children: [
        { id: "return_rate", dataset: "ret", field: "m.return_rate", direction: "down_is_good" },
      ],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["rev", readyState("m.rev", 1100, 1000, "currency")],
        ["ret", readyState("m.return_rate", 0.12, 0.1, "percent")],
      ]),
      new Set(["rev"]),
    );
    const [ret] = resolved.children;
    expect(ret?.attribution).toMatchObject({
      mode: "directional",
      isEstimated: true,
      sentiment: "bad",
    });
    expect(ret?.attribution?.delta).toBeLessThan(0);
  });

  it("chains root-unit impacts across signed_sum, product, sum, and quotient so leaves sum to root change", () => {
    const root: DriverNode = {
      id: "net_rev",
      dataset: "net_rev",
      field: "m.net_rev",
      relation: "signed_sum",
      children: [
        {
          id: "gross",
          dataset: "gross",
          field: "m.gross",
          sign: "add",
          relation: "product",
          children: [
            { id: "orders", dataset: "orders", field: "m.orders" },
            {
              id: "aov",
              dataset: "aov",
              field: "m.aov",
              relation: "product",
              children: [
                {
                  id: "ipo",
                  dataset: "ipo",
                  field: "m.ipo",
                  relation: "sum",
                  children: [
                    { id: "apparel_ipo", dataset: "apparel_ipo", field: "m.apparel_ipo" },
                    { id: "comfort_ipo", dataset: "comfort_ipo", field: "m.comfort_ipo" },
                  ],
                },
                { id: "ppi", dataset: "ppi", field: "m.ppi" },
              ],
            },
          ],
        },
        {
          id: "discounts",
          dataset: "discounts",
          field: "m.discounts",
          sign: "subtract",
          direction: "down_is_good",
          relation: "quotient",
          children: [
            { id: "disc_num", dataset: "disc_num", field: "m.disc_num" },
            { id: "disc_den", dataset: "disc_den", field: "m.disc_den" },
          ],
        },
      ],
    };

    const states = new Map<string, DriverDatasetState>([
      ["net_rev", readyState("m.net_rev", 93_900, 75_000, "currency")],
      ["gross", readyState("m.gross", 102_900, 80_000, "currency")],
      ["orders", readyState("m.orders", 1_250, 1_000, "number")],
      ["aov", readyState("m.aov", 82.32, 80, "currency")],
      ["ipo", readyState("m.ipo", 1.96, 2.0, "number")],
      ["apparel_ipo", readyState("m.apparel_ipo", 0.68, 1.2, "number")],
      ["comfort_ipo", readyState("m.comfort_ipo", 1.28, 0.8, "number")],
      ["ppi", readyState("m.ppi", 42, 40, "currency")],
      ["discounts", readyState("m.discounts", 9_000, 5_000, "currency")],
      ["disc_num", readyState("m.disc_num", 45_000, 20_000, "currency")],
      ["disc_den", readyState("m.disc_den", 5, 4, "number")],
    ]);

    const resolved = resolveDriverTree(
      root,
      states,
      new Set(["net_rev", "gross", "aov", "ipo", "discounts"]),
    );
    const byId = new Map<string, number>();
    const collect = (node: typeof resolved): void => {
      if (node.attribution?.rootDelta !== null && node.attribution?.rootDelta !== undefined) {
        byId.set(node.id, node.attribution.rootDelta);
      }
      node.children.forEach(collect);
    };
    collect(resolved);

    // Near-zero-change parent (ipo delta = -0.04) with offsetting children (-0.52 and +0.48):
    // midOrders = 1125, midPPI = 41 => M(ipo) = 1125 * 41 = 46,125 $/item-per-order
    expect(byId.get("ipo")).toBeCloseTo(46_125 * -0.04, 4);
    expect(byId.get("apparel_ipo")).toBeCloseTo(46_125 * -0.52, 4);
    expect(byId.get("comfort_ipo")).toBeCloseTo(46_125 * 0.48, 4);
    expect((byId.get("apparel_ipo") ?? 0) + (byId.get("comfort_ipo") ?? 0)).toBeCloseTo(
      byId.get("ipo") ?? 0,
      4,
    );

    // Subtracted quotient branch flips signs into root units and still reconciles
    expect(byId.get("disc_num")).toBeLessThan(0);
    expect(byId.get("disc_den")).toBeGreaterThan(0);
    expect((byId.get("disc_num") ?? 0) + (byId.get("disc_den") ?? 0)).toBeCloseTo(-4_000, 4);

    // All reconciling leaf root impacts sum exactly to root's change (+18,900)
    const leaves = reconcilingLeafImpacts(resolved);
    expect(leaves).toHaveLength(6);
    expect(leaves.reduce((sum, item) => sum + item.rootDelta, 0)).toBeCloseTo(18_900, 4);
  });

  it("marks directional subtrees as root estimates and excludes them from reconciling leaf totals", () => {
    const root: DriverNode = {
      id: "net_rev",
      dataset: "net_rev",
      field: "m.net_rev",
      relation: "product",
      children: [
        { id: "orders", dataset: "orders", field: "m.orders" },
        {
          id: "aov",
          dataset: "aov",
          field: "m.aov",
          relation: "directional",
          children: [
            {
              id: "units",
              dataset: "units",
              field: "m.units",
              relation: "sum",
              children: [{ id: "units_ecom", dataset: "units_ecom", field: "m.units" }],
            },
            { id: "price", dataset: "price", field: "m.price" },
          ],
        },
      ],
    };

    const states = new Map<string, DriverDatasetState>([
      ["net_rev", readyState("m.net_rev", 120_000, 100_000, "currency")],
      ["orders", readyState("m.orders", 1_200, 1_000, "number")],
      ["aov", readyState("m.aov", 100, 100, "currency")],
      ["units", readyState("m.units", 2.1, 2.0, "number")],
      ["units_ecom", readyState("m.units", 2.1, 2.0, "number")],
      ["price", readyState("m.price", 48, 50, "currency")],
    ]);

    const resolved = resolveDriverTree(root, states, new Set(["net_rev", "aov", "units"]));
    const aov = resolved.children[1];
    const units = aov?.children[0];
    const unitsEcom = units?.children[0];

    expect(units?.attribution?.isRootEstimated).toBe(true);
    expect(units?.attribution?.rootDelta).not.toBeNull();
    // Descendants inside a directional branch also inherit isRootEstimated
    expect(unitsEcom?.attribution?.isRootEstimated).toBe(true);

    // Reconciling leaves stop at AOV (directional parent) and never count directional children
    const leaves = reconcilingLeafImpacts(resolved);
    expect(leaves.map((item) => item.id)).toEqual(["orders", "aov"]);
    expect(leaves.reduce((sum, item) => sum + item.rootDelta, 0)).toBeCloseTo(20_000, 4);
  });

  it("groups repeated fields across leaves without double-counting parents", () => {
    // Net sales = Gross sales - Discounts
    // Gross sales = Volume × Gross price
    // Discounts = Volume × Discount per unit
    // Field m.volume appears in two leaves; m.gross is a parent and must not be double-counted.
    const root: DriverNode = {
      id: "net",
      dataset: "net",
      field: "m.net",
      relation: "signed_sum",
      children: [
        {
          id: "gross",
          dataset: "gross",
          field: "m.gross",
          sign: "add",
          relation: "product",
          children: [
            { id: "vol_gross", dataset: "vol", field: "m.volume" },
            { id: "price", dataset: "price", field: "m.price" },
          ],
        },
        {
          id: "disc",
          dataset: "disc",
          field: "m.disc",
          sign: "subtract",
          direction: "down_is_good",
          relation: "product",
          children: [
            { id: "vol_disc", dataset: "vol", field: "m.volume" },
            { id: "disc_rate", dataset: "disc_rate", field: "m.disc_per_unit" },
          ],
        },
      ],
    };

    const states = new Map<string, DriverDatasetState>([
      ["net", readyState("m.net", 108_000, 90_000, "currency")],
      ["gross", readyState("m.gross", 120_000, 100_000, "currency")],
      ["disc", readyState("m.disc", 12_000, 10_000, "currency")],
      ["vol", readyState("m.volume", 1_200, 1_000, "number")],
      ["price", readyState("m.price", 100, 100, "currency")],
      ["disc_rate", readyState("m.disc_per_unit", 10, 10, "currency")],
    ]);

    const resolved = resolveDriverTree(root, states, new Set(["net", "gross", "disc"]));
    const ranked = rankDriverImpactsByField(resolved);

    // Volume: +20,000 from gross and -2,000 from discounts => +18,000 net
    expect(ranked[0]).toEqual({
      field: "m.volume",
      rootDelta: 18_000,
      nodeIds: ["vol_gross", "vol_disc"],
    });
    expect(ranked.some((item) => item.field === "m.gross")).toBe(false);
    expect(ranked.reduce((sum, item) => sum + item.rootDelta, 0)).toBeCloseTo(18_000, 4);
  });
});
