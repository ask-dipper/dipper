import { expect, it } from "bun:test";
import type { DatasetResult, DriverNode } from "@dipper/contracts";
import {
  reconcilingLeafImpacts,
  resolveDriverTree,
  type DriverDatasetState,
} from "./driver-tree-math.ts";
import { waterfallSteps } from "./driver-tree-waterfall.ts";

type Change = readonly [prior: number, current: number];

function ready([prior, current]: Change): DriverDatasetState {
  const result: DatasetResult = {
    columns: [{ name: "v", title: "V", type: "number" }],
    current: { dates: null, rows: [{ v: current }], truncated: false },
    comparison: {
      compare: "previous_period",
      dates: { match: "in", periods: [] },
      rows: [{ v: prior }],
      truncated: false,
    },
    note: null,
  };
  return { status: "ready", result };
}

const leaf = (id: string): DriverNode => ({ id, dataset: id, field: "v" });

function resolve(root: DriverNode, values: Record<string, Change>) {
  const states = new Map(Object.entries(values).map(([id, change]) => [id, ready(change)]));
  return resolveDriverTree(root, states, new Set(states.keys()));
}

const quotient: DriverNode = {
  ...leaf("rate"),
  relation: "quotient",
  children: [leaf("a"), leaf("b")],
};

const cases: readonly {
  readonly name: string;
  readonly relation: "product" | "quotient";
  readonly parent: Change;
  readonly children: readonly [Change, Change];
  readonly impacts: readonly [number, number];
}[] = [
  // Each factor's change times the other's average.
  {
    name: "a product",
    relation: "product",
    parent: [50, 72],
    children: [
      [10, 12],
      [5, 6],
    ],
    impacts: [11, 11],
  },
  // 5 / ln(1.5) times ln(1.8), and times -ln(1.2).
  {
    name: "a quotient of positive amounts",
    relation: "quotient",
    parent: [10, 15],
    children: [
      [100, 180],
      [10, 12],
    ],
    impacts: [7.2483, -2.2483],
  },
  // No logarithm below zero, so the midpoints of both periods: 50 / 11, and -0.25 * 2 / 11.
  {
    name: "a quotient whose numerator was negative",
    relation: "quotient",
    parent: [-2, 2.5],
    children: [
      [-20, 30],
      [10, 12],
    ],
    impacts: [4.54545, -0.04545],
  },
];

it.each(cases)(
  "splits the change of $name between its children",
  ({ relation, parent, children, impacts }) => {
    const tree = resolve(
      { ...quotient, relation },
      { rate: parent, a: children[0], b: children[1] },
    );
    const deltas = tree.children.map(({ attribution }) => attribution?.delta);
    expect(deltas).toHaveLength(2);
    expect(deltas[0]).toBeCloseTo(impacts[0], 4);
    expect(deltas[1]).toBeCloseTo(impacts[1], 4);
  },
);

it.each([
  { name: "positive", a: [100, 180], rate: [10, 15.5], explained: 5 },
  { name: "signed", a: [-20, 30], rate: [-2, 2.6], explained: 4.5 },
] as const)("counts the residual of a $name quotient exactly once", ({ a, rate, explained }) => {
  const tree = resolve(quotient, { rate, a, b: [10, 12] });
  expect(tree.reconciliation?.status).toBe("adjusted");
  const leaves = reconcilingLeafImpacts(tree);
  const actual = leaves.filter((item) => !item.isSynthetic);
  expect(actual).toHaveLength(2);
  expect(actual.reduce((sum, item) => sum + item.rootDelta, 0)).toBeCloseTo(explained, 9);
  const gap = rate[1] - rate[0] - explained;
  expect(leaves.find((item) => item.isSynthetic)?.rootDelta).toBeCloseTo(gap, 9);
  expect(waterfallSteps(tree)?.find((step) => step.kind === "unattributed")?.value).toBeCloseTo(
    gap,
    9,
  );
});

it.each([
  [0, 12],
  [10, 0],
] as const)(
  "withholds quotient contributions when the denominator changes from %i to %i",
  (prior, current) => {
    const tree = resolve(quotient, { rate: [10, 15], a: [100, 180], b: [prior, current] });
    expect(tree.reconciliation?.status).toBe("incomplete");
    expect(tree.children.map((child) => child.attribution?.delta)).toEqual([null, null]);
    expect(waterfallSteps(tree)).toBeUndefined();
  },
);

it("keeps a branch's own changes when it cannot explain its parent", () => {
  const subtotal = { ...leaf("a"), children: [leaf("x"), leaf("y")] };
  const tree = resolve(
    { ...leaf("root"), children: [subtotal, leaf("b")] },
    {
      root: [100, 200],
      a: [10, 15],
      b: [30, 40],
      x: [6, 13],
      y: [4, 2],
    },
  );
  expect(tree.reconciliation?.status).toBe("unreconciled");
  expect(tree.children.map((node) => node.delta)).toEqual([5, 10]);
  expect(tree.children.map((node) => node.attribution?.delta)).toEqual([null, null]);
  expect(tree.children[0]?.children.map((node) => node.attribution?.delta)).toEqual([7, -2]);
  expect(reconcilingLeafImpacts(tree)).toEqual([]);
  expect(waterfallSteps(tree)).toBeUndefined();
});

it("passes the effects of a formula through a branch without assigning anything to a directional child", () => {
  const volume: DriverNode = { ...leaf("units"), children: [leaf("online"), leaf("store")] };
  const price: DriverNode = { ...leaf("price"), relation: "directional", children: [leaf("list")] };
  const tree = resolve(
    {
      ...leaf("sales"),
      relation: "formula",
      formula: "units * price",
      children: [volume, price],
    },
    {
      sales: [50, 72],
      units: [10, 12],
      online: [8, 11],
      store: [2, 1],
      price: [5, 6],
      list: [7, 8],
    },
  );
  expect(reconcilingLeafImpacts(tree).map(({ id, rootDelta }) => [id, rootDelta])).toEqual([
    ["online", 16.5],
    ["store", -5.5],
    ["price", 11],
  ]);
  expect(tree.children[1]?.children[0]?.attribution?.rootDelta).toBeNull();
});

it("keeps offsetting contributions when a product factor stays flat", () => {
  const units: DriverNode = { ...leaf("units"), children: [leaf("online"), leaf("store")] };
  const tree = resolve(
    { ...leaf("sales"), relation: "product", children: [units, leaf("price")] },
    {
      sales: [50, 60],
      units: [10, 10],
      online: [8, 9],
      store: [2, 1],
      price: [5, 6],
    },
  );
  expect(reconcilingLeafImpacts(tree).map(({ rootDelta }) => rootDelta)).toEqual([5.5, -5.5, 10]);
});

it("leaves a small residual in the waterfall even if the real contributions dwarf it", () => {
  const tree = resolve(quotient, { rate: [10, 15.01], a: [100, 180], b: [10, 12] });
  expect(tree.reconciliation?.status).toBe("adjusted");
  const steps = waterfallSteps(tree);
  expect(steps?.find((step) => step.kind === "unattributed")?.value).toBeCloseTo(0.01, 9);
  expect(steps?.at(-2)?.end).toBeCloseTo(5.01, 9);
});

it("does not call a tenfold mismatch in a small rate a rounding error", () => {
  const tree = resolve(quotient, { rate: [1e-8, 2e-8], a: [10, 20], b: [1e8, 1e8] });
  expect(tree.reconciliation?.status).toBe("unreconciled");
  expect(reconcilingLeafImpacts(tree)).toEqual([]);
});
