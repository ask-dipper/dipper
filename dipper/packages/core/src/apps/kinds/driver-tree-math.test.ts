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

it("does not call a tenfold mismatch in a small rate a rounding error", () => {
  const tree = resolve(quotient, { rate: [1e-8, 2e-8], a: [10, 20], b: [1e8, 1e8] });
  expect(tree.reconciliation?.status).toBe("unreconciled");
  expect(reconcilingLeafImpacts(tree)).toEqual([]);
});
