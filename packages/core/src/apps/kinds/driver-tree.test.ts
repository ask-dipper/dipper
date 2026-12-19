import { describe, expect, it } from "bun:test";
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
import { driverTreeNote } from "./driver-tree-hints.ts";
import {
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

describe("driver tree formula validation", () => {
  type Root = DriverTreeComponent["root"];
  const GOOD: Partial<Root> = { relation: "formula", formula: "gross * (1 - rate)" };
  const tree = (root: Partial<Root>): DriverTreeComponent => ({
    id: "tree",
    type: "driver_tree",
    root: {
      id: "net",
      dataset: "totals",
      field: "orders.net_revenue",
      children: [
        { id: "gross", dataset: "totals", field: "orders.net_revenue" },
        { id: "rate", dataset: "totals", field: "orders.net_revenue" },
      ],
      ...root,
    },
  });
  const datasets = {
    totals: { type: "cube" as const, cube: "orders", measures: ["orders.net_revenue"] },
  };
  const problems = (root: Partial<Root>): string[] => driverTreeProblems(tree(root), datasets);

  it("accepts a formula over every child's id", () => {
    expect(Value.Check(driverTree.schema, tree(GOOD))).toBe(true);
    expect(problems(GOOD)).toEqual([]);
  });

  it("refuses a formula that is missing, misplaced, unreadable, or out of step with the children", () => {
    expect(problems({ relation: "formula" })).toEqual<unknown>([
      expect.stringContaining("has relation formula but no formula"),
    ]);
    expect(problems({ ...GOOD, relation: "product" })).toEqual<unknown>([
      expect.stringContaining("sets formula, which only a node with relation formula takes"),
    ]);
    expect(problems({ relation: "formula", formula: "gross * (1 - " })).toEqual<unknown>([
      expect.stringContaining("formula can't be read"),
    ]);
    expect(problems({ relation: "formula", formula: "gross * (1 - discount)" })).toEqual<unknown>([
      expect.stringContaining("names discount, which isn't one of its children"),
    ]);
    expect(problems({ relation: "formula", formula: "gross * 2" })).toEqual<unknown>([
      expect.stringContaining("leaves out its child rate"),
    ]);
    expect(
      problems({
        ...GOOD,
        children: [
          { id: "gross", dataset: "totals", field: "orders.net_revenue" },
          { dataset: "totals", field: "orders.net_revenue" },
        ],
      }),
    ).toEqual<unknown>([expect.stringContaining("each of its children needs an id")]);
  });
});

describe("driver tree period totals", () => {
  const node = { dataset: "totals", field: "orders.count" };
  function resolve(result: DatasetResult) {
    return resolveDriverTree(
      node,
      new Map([[node.dataset, { status: "ready", result }]]),
      new Set(),
    );
  }

  it.each([
    [
      [4, 16],
      [8, 2],
    ],
    [[4, 16], [10]],
    [[20], [8, 2]],
    [[], [8, 2]],
  ])("never treats the first row of %j vs %j as a period total", (now, prior) => {
    const result = makeResult(node.field, 20, 10);
    const rows = (counts: number[]) => counts.map((count) => ({ [node.field]: count }));
    expect(
      resolve({
        ...result,
        current: { ...result.current, rows: rows(now) },
        comparison: result.comparison && { ...result.comparison, rows: rows(prior) },
      }),
    ).toMatchObject({
      status: "error",
      errorMessage: "Remove grouping. Use one total per period for totals.",
      current: null,
      prior: null,
      delta: null,
      pctChange: null,
    });
  });

  it("refuses a partial period even when only one row was returned", () => {
    const result = makeResult(node.field, 20, 10);
    expect(resolve({ ...result, current: { ...result.current, truncated: true } }).status).toBe(
      "error",
    );
    expect(
      resolve({
        ...result,
        comparison: result.comparison && { ...result.comparison, truncated: true },
      }).status,
    ).toBe("error");
  });

  it("keeps single totals and distinguishes an empty period from two empty periods", () => {
    const periods = (now: number | null, prior: number | null) =>
      resolve(makeResult(node.field, now, prior));
    expect(periods(20, 10)).toMatchObject({ status: "ready", delta: 10, pctChange: 1 });
    expect(periods(20, null)).toMatchObject({ current: 20, prior: 0, delta: 20 });
    expect(periods(null, 10)).toMatchObject({ current: 0, prior: 10, delta: -10 });
    expect(periods(null, null)).toMatchObject({ current: null, prior: null, delta: null });
    expect(resolve(makeResult(node.field, 20))).toMatchObject({ current: 20, prior: null });
  });
});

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
    expect(partialError.children[0]?.attribution).toMatchObject({
      mode: "directional",
      delta: null,
    });
    expect(partialError.children[1]).toMatchObject({
      status: "error",
      errorMessage: "Access denied",
      errorCode: "restricted",
    });
  });

  it("shows no contribution amount for directional drivers, and leads with the largest relative move", () => {
    const root: DriverNode = {
      id: "margin",
      dataset: "margin",
      field: "m.margin",
      relation: "directional",
      children: [
        {
          id: "return_rate",
          dataset: "returns",
          field: "m.return_rate",
          direction: "down_is_good",
        },
        { id: "sessions", dataset: "sessions", field: "m.sessions" },
      ],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["margin", readyState("m.margin", 100_000, 110_000, "currency")],
        ["returns", readyState("m.return_rate", 0.05, 0.04, "percent")],
        ["sessions", readyState("m.sessions", 10_100, 10_000, "number")],
      ]),
      new Set(["margin"]),
    );
    const [ret, sessions] = resolved.children;
    expect(resolved.reconciliation).toMatchObject({ status: "directional" });
    for (const child of [ret, sessions]) {
      expect(child?.attribution).toMatchObject({
        mode: "directional",
        operator: "~",
        delta: null,
        rootDelta: null,
        sentiment: "neutral",
      });
    }
    expect(ret?.attribution?.childPctChange).toBeCloseTo(0.25, 6);
    expect(ret?.sentiment).toBe("bad");
    expect(ret?.isPrimaryDriver).toBe(true);
    expect(sessions?.isPrimaryDriver).toBe(false);
  });

  const NET_PER_UNIT: DriverNode = {
    id: "net_per_unit",
    dataset: "net",
    field: "m.net_per_unit",
    relation: "formula",
    formula: "gross_per_unit * (1 - discount_rate - refund_rate)",
    children: [
      { id: "gross_per_unit", dataset: "gross", field: "m.gross_per_unit" },
      { id: "discount_rate", dataset: "disc", field: "m.discount_rate", direction: "down_is_good" },
      { id: "refund_rate", dataset: "refund", field: "m.refund_rate", direction: "down_is_good" },
    ],
  };
  const netOf = (gross: number, discount: number, refund: number): number =>
    gross * (1 - discount - refund);
  const NET_STATES: readonly (readonly [string, DriverDatasetState])[] = [
    ["gross", readyState("m.gross_per_unit", 277.65, 270.59, "currency")],
    ["disc", readyState("m.discount_rate", 0.33, 0.34, "percent")],
    ["refund", readyState("m.refund_rate", 0.0003, 0.0004, "percent")],
  ];

  it("splits a formula parent's change among its children so they add up to it", () => {
    const current = netOf(277.65, 0.33, 0.0003);
    const prior = netOf(270.59, 0.34, 0.0004);
    const resolved = resolveDriverTree(
      NET_PER_UNIT,
      new Map([["net", readyState("m.net_per_unit", current, prior, "currency")], ...NET_STATES]),
      new Set(["net_per_unit"]),
    );
    expect(resolved.reconciliation).toMatchObject({ status: "reconciled" });
    expect(resolved.children).toHaveLength(3);
    const [gross, discount, refund] = resolved.children;
    const deltas = resolved.children.map((child) => child.attribution?.delta ?? 0);
    expect(deltas.reduce((sum, item) => sum + item, 0)).toBeCloseTo(current - prior, 9);
    expect(gross?.attribution).toMatchObject({
      operator: "ƒ",
      mode: "variance",
      sentiment: "good",
    });
    // A lower discount rate raises the parent, so its contribution is positive and good.
    expect(discount?.attribution?.delta).toBeCloseTo(2.741, 2);
    expect(discount?.attribution?.sentiment).toBe("good");
    // A 0.01 point move in refund rate is worth cents of the $7.46 change.
    expect(refund?.attribution?.delta).toBeCloseTo(0.027, 2);
    expect(gross?.isPrimaryDriver).toBe(true);
  });

  it("adds Other for what a formula or a product leaves over, so every level still adds up", () => {
    const formula = resolveDriverTree(
      NET_PER_UNIT,
      new Map([["net", readyState("m.net_per_unit", 186.5, 178.6, "currency")], ...NET_STATES]),
      new Set(["net_per_unit"]),
    );
    expect(formula.reconciliation).toMatchObject({ status: "adjusted" });
    expect(formula.children.at(-1)).toMatchObject({ isSynthetic: true });
    const formulaTotal = formula.children.reduce((sum, c) => sum + (c.attribution?.delta ?? 0), 0);
    expect(formulaTotal).toBeCloseTo(186.5 - 178.6, 9);

    const product = resolveDriverTree(
      {
        id: "rev_per_order",
        dataset: "rev",
        field: "m.rev_per_order",
        relation: "product",
        children: [
          { id: "units", dataset: "units", field: "m.units" },
          { id: "price", dataset: "price", field: "m.price" },
        ],
      },
      new Map([
        ["rev", readyState("m.rev_per_order", 257.3, 252.43, "currency")],
        ["units", readyState("m.units", 1.38, 1.42, "number")],
        ["price", readyState("m.price", 186, 179, "currency")],
      ]),
      new Set(["rev_per_order"]),
    );
    expect(product.reconciliation).toMatchObject({ status: "adjusted" });
    const [units, price, other] = product.children;
    expect(units?.attribution?.delta).toBeCloseTo(-0.04 * 182.5, 6);
    expect(price?.attribution?.delta).toBeCloseTo(7 * 1.4, 6);
    expect(other).toMatchObject({ isSynthetic: true });
    const productTotal = product.children.reduce((sum, c) => sum + (c.attribution?.delta ?? 0), 0);
    expect(productTotal).toBeCloseTo(257.3 - 252.43, 9);
  });

  it("reports a product whose children are far from multiplying to it as unreconciled", () => {
    const resolved = resolveDriverTree(
      {
        id: "rev",
        dataset: "rev",
        field: "m.rev",
        relation: "product",
        children: [
          { id: "orders", dataset: "orders", field: "m.orders" },
          { id: "aov", dataset: "aov", field: "m.aov" },
        ],
      },
      new Map([
        ["rev", readyState("m.rev", 1_000, 900, "currency")],
        ["orders", readyState("m.orders", 10, 9, "number")],
        ["aov", readyState("m.aov", 50, 50, "currency")],
      ]),
      new Set(["rev"]),
    );
    expect(resolved.reconciliation).toMatchObject({
      status: "unreconciled",
      message: "Child measures do not combine to the parent; showing unadjusted values.",
    });
    expect(resolved.children).toHaveLength(2);
  });

  it("reports a rate whose children are far from dividing to it as unreconciled", () => {
    // The children say 6% and 5%, twice the parent's 3%: a gap that small only beside the number 1.
    const resolved = resolveDriverTree(
      {
        id: "rate",
        dataset: "rate",
        field: "m.rate",
        relation: "quotient",
        children: [
          { id: "orders", dataset: "orders", field: "m.orders" },
          { id: "sessions", dataset: "sessions", field: "m.sessions" },
        ],
      },
      new Map([
        ["rate", readyState("m.rate", 0.03, 0.03, "percent")],
        ["orders", readyState("m.orders", 600, 500, "number")],
        ["sessions", readyState("m.sessions", 10_000, 10_000, "number")],
      ]),
      new Set(["rate"]),
    );
    expect(resolved.reconciliation).toMatchObject({ status: "unreconciled" });
    expect(resolved.children).toHaveLength(2);
    expect(driverTreeNote(resolved)).toContain("Node rate's children don't combine to it");
  });

  it("carries formula contributions up to the root so its leaves add up to the root's change", () => {
    const current = netOf(277.65, 0.33, 0.0003);
    const prior = netOf(270.59, 0.34, 0.0004);
    const root: DriverNode = {
      id: "net_sales",
      dataset: "sales",
      field: "m.net_sales",
      relation: "product",
      children: [{ id: "units", dataset: "units", field: "m.units" }, NET_PER_UNIT],
    };
    const resolved = resolveDriverTree(
      root,
      new Map([
        ["sales", readyState("m.net_sales", 1_100 * current, 1_000 * prior, "currency")],
        ["units", readyState("m.units", 1_100, 1_000, "number")],
        ["net", readyState("m.net_per_unit", current, prior, "currency")],
        ...NET_STATES,
      ]),
      new Set(["net_sales", "net_per_unit"]),
    );
    const leaves = reconcilingLeafImpacts(resolved);
    expect(leaves.map((item) => item.id)).toEqual([
      "units",
      "gross_per_unit",
      "discount_rate",
      "refund_rate",
    ]);
    expect(leaves.reduce((sum, item) => sum + item.rootDelta, 0)).toBeCloseTo(
      1_100 * current - 1_000 * prior,
      6,
    );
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

  it("gives directional subtrees no root amounts and excludes them from reconciling leaf totals", () => {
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

    expect(units?.attribution).toMatchObject({ delta: null, rootDelta: null });
    // Inside a directional branch a child still adds up to its own parent, but not to the root.
    expect(unitsEcom?.attribution?.delta).toBeCloseTo(0.1, 9);
    expect(unitsEcom?.attribution?.rootDelta).toBeNull();

    // Reconciling leaves stop at AOV (directional parent) and never count directional children
    const leaves = reconcilingLeafImpacts(resolved);
    expect(leaves.map((item) => item.id)).toEqual(["orders", "aov"]);
    expect(leaves.reduce((sum, item) => sum + item.rootDelta, 0)).toBeCloseTo(20_000, 4);
  });

  it("tells the author which relation a directional node's children fit, and when none adds up", () => {
    const tree = (relation: DriverNode["relation"]): DriverNode => ({
      id: "rev",
      dataset: "rev",
      field: "m.rev",
      relation,
      children: [
        { id: "orders", dataset: "orders", field: "m.orders" },
        { id: "aov", dataset: "aov", field: "m.aov" },
      ],
    });
    const states = (aov: number): Map<string, DriverDatasetState> =>
      new Map([
        ["rev", readyState("m.rev", 1_200, 900, "currency")],
        ["orders", readyState("m.orders", 12, 10, "number")],
        ["aov", readyState("m.aov", aov, 90, "currency")],
      ]);
    const note = (relation: DriverNode["relation"], aov: number): string | undefined =>
      driverTreeNote(resolveDriverTree(tree(relation), states(aov), new Set(["rev"])));

    expect(note("product", 100)).toBeUndefined();
    expect(note("directional", 100)).toBe(
      "Node rev is directional, but its children fit relation product: set relation product so each child shows its contribution.",
    );
    expect(note("directional", 70)).toContain("set relation formula with that arithmetic");
    expect(note("product", 70)).toContain("don't combine to it under relation product");
  });
});
