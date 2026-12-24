import { expect, it } from "bun:test";
import type { DatasetResult, DriverNode } from "@dipper/contracts";
import { resolveDriverTree, type DriverDatasetState } from "./driver-tree-math.ts";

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
    const leaf = (id: string): DriverNode => ({ id, dataset: id, field: "v" });
    const root: DriverNode = {
      id: "root",
      dataset: "root",
      field: "v",
      relation,
      children: [leaf("a"), leaf("b")],
    };
    const states = new Map([
      ["root", ready(parent)],
      ["a", ready(children[0])],
      ["b", ready(children[1])],
    ]);
    const deltas = resolveDriverTree(root, states, new Set(["root"])).children.map(
      ({ attribution }) => attribution?.delta,
    );
    expect(deltas).toHaveLength(2);
    expect(deltas[0]).toBeCloseTo(impacts[0], 4);
    expect(deltas[1]).toBeCloseTo(impacts[1], 4);
  },
);
