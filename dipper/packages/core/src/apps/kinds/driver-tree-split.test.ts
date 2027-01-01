import { describe, expect, it } from "bun:test";
import type { DatasetResult, DriverNode } from "@dipper/contracts";
import { resolveDriverTree, type DriverDatasetState } from "./driver-tree-math.ts";
import { applyDriverSplits, type DriverNodeSplitState } from "./driver-tree-split.ts";

const REV = "sales.net_revenue";
const AOV = "orders.average_order_value";

function scalarResult(field: string, cur: number, prev?: number, aggType = "sum"): DatasetResult {
  return {
    columns: [{ name: field, title: field, type: "number", format: "currency", aggType }],
    current: { dates: null, rows: [{ [field]: cur }], truncated: false },
    comparison:
      prev === undefined
        ? null
        : {
            compare: "previous_period",
            dates: { match: "in", periods: [] },
            rows: [{ [field]: prev }],
            truncated: false,
          },
    note: null,
  };
}

type SliceRow = readonly [string | null, number | string | null];

function splitResult(
  field: string,
  dimension: string,
  currentRows: readonly SliceRow[],
  opts: {
    readonly priorRows?: readonly SliceRow[] | undefined;
    readonly aggType?: string;
  } = {},
): DatasetResult {
  const { priorRows, aggType = "sum" } = opts;
  return {
    columns: [
      { name: dimension, title: dimension, type: "string" },
      { name: field, title: field, type: "number", format: "currency", aggType },
    ],
    current: {
      dates: null,
      rows: currentRows.map(([d, v]) => ({ [dimension]: d, [field]: v })),
      truncated: false,
    },
    comparison:
      priorRows === undefined
        ? null
        : {
            compare: "previous_period",
            dates: { match: "in", periods: [] },
            rows: priorRows.map(([d, v]) => ({ [dimension]: d, [field]: v })),
            truncated: false,
          },
    note: null,
  };
}

const ROOT: DriverNode = {
  id: "net_rev",
  label: "Net revenue",
  dataset: "totals",
  field: REV,
  children: [{ id: "aov", label: "AOV", dataset: "aov_ds", field: AOV }],
};

describe("applyDriverSplits", () => {
  function comparedSlices(currentRows: SliceRow[], priorRows: SliceRow[], aggType: string) {
    const dimension = "sales.region";
    const field = aggType === "avg" ? AOV : REV;
    const split: DriverNodeSplitState = {
      status: "ready",
      spec: { dimension, dimensionTitle: "Region" },
      result: splitResult(field, dimension, currentRows, { priorRows, aggType }),
    };
    const applied = applyDriverSplits({ ...ROOT, field }, new Map(), new Map([["net_rev", split]]));
    const { children } = resolveDriverTree(
      applied.root,
      applied.datasetStates,
      new Set(["net_rev"]),
    );
    return Object.fromEntries(
      children.map(
        ({ node, current, prior, delta }) =>
          [node.label ?? node.field, { current, prior, delta }] as const,
      ),
    );
  }

  it("does not invent a zero average for a period without that slice", () => {
    const slices = comparedSlices(
      [
        ["East", 10],
        ["North", 0],
      ],
      [
        ["West", 8],
        ["North", 4],
      ],
      "avg",
    );
    expect(slices).toEqual({
      East: { current: 10, prior: null, delta: null },
      West: { current: null, prior: 8, delta: null },
      North: { current: 0, prior: 4, delta: -4 },
    });
  });

  it("keeps an all-null period unknown in the Other row", () => {
    const first = Array.from({ length: 6 }, (_, i): SliceRow => [String(i), 100]);
    const slices = comparedSlices(
      [...first, ["East", null], ["West", null]],
      [
        ["East", 2],
        ["West", 3],
      ],
      "sum",
    );
    expect(slices["Other (2 more)"]).toEqual({ current: null, prior: 5, delta: null });
  });

  it("joins repeated slices by dimension and ranks them by the size of the change", () => {
    const dimension = "sales.region";
    const result = splitResult(
      REV,
      dimension,
      [
        ["East", "15"],
        ["East", null],
        ["East", 5],
        ["West", 35],
        ["", 10],
        [null, 5],
      ],
      {
        priorRows: [
          ["East", 15],
          ["South", 45],
        ],
      },
    );
    const split: DriverNodeSplitState = {
      status: "ready",
      spec: { dimension, dimensionTitle: "Region" },
      result,
    };
    const applied = applyDriverSplits(ROOT, new Map(), new Map([["net_rev", split]]));
    const { children } = resolveDriverTree(
      applied.root,
      applied.datasetStates,
      new Set(["net_rev"]),
    );
    expect(children.map(({ node, current, prior }) => [node.label, current, prior])).toEqual([
      ["South", 0, 45],
      ["West", 35, 0],
      ["(blank)", 15, 0],
      ["East", 20, 15],
    ]);
  });

  it("keeps top 6 slices plus Other (N more) for additive sums and shows all 7 when tail has 1", () => {
    const nineCurrent: [string, number][] = Array.from({ length: 9 }, (_, i) => [
      `Region ${String(i + 1)}`,
      (9 - i) * 100,
    ]);
    const ninePrior: [string, number][] = Array.from({ length: 9 }, (_, i) => [
      `Region ${String(i + 1)}`,
      (9 - i) * 90,
    ]);
    const baseStates = new Map<string, DriverDatasetState>([
      ["totals", { status: "ready", result: scalarResult(REV, 4500, 4050) }],
      ["aov_ds", { status: "ready", result: scalarResult(AOV, 50, 45, "number") }],
    ]);
    const splits = new Map<string, DriverNodeSplitState>([
      [
        "net_rev",
        {
          status: "ready",
          spec: { dimension: "sales.region", dimensionTitle: "Region" },
          result: splitResult(REV, "sales.region", nineCurrent, { priorRows: ninePrior }),
        },
      ],
    ]);

    const applied = applyDriverSplits(ROOT, baseStates, splits);
    const resolved = resolveDriverTree(applied.root, applied.datasetStates, new Set(["net_rev"]));

    expect(applied.root.relation).toBe("sum");
    expect(resolved.children).toHaveLength(7);
    const lastChild = resolved.children[6];
    expect(lastChild?.id).toBe("net_rev__split__other");
    expect(lastChild?.node.label).toBe("Other (3 more)");
    expect(lastChild?.current).toBe(300 + 200 + 100);
    expect(applied.origins.get("net_rev__split__other")?.isRolledUpOther).toBe(true);
    expect(resolved.reconciliation?.status).toBe("reconciled");

    // 7 slices should not roll the 7th into "Other (1 more)".
    const sevenApplied = applyDriverSplits(
      ROOT,
      baseStates,
      new Map<string, DriverNodeSplitState>([
        [
          "net_rev",
          {
            status: "ready",
            spec: { dimension: "sales.region", dimensionTitle: "Region" },
            result: splitResult(REV, "sales.region", nineCurrent.slice(0, 7)),
          },
        ],
      ]),
    );
    expect(sevenApplied.root.children).toHaveLength(7);
    expect(sevenApplied.origins.get("net_rev__split__other")).toBeUndefined();
  });
});
