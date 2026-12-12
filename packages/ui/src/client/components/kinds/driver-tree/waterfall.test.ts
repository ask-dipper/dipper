import type { ResolvedDriverNode } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { waterfallSteps } from "./waterfall.ts";

function node(
  id: string,
  rootDelta: number | null,
  children: readonly ResolvedDriverNode[] = [],
  extra: Partial<ResolvedDriverNode> = {},
): ResolvedDriverNode {
  return {
    id,
    node: { id, label: `Label ${id}`, dataset: "d", field: "m.value" },
    depth: 1,
    status: "ready",
    current: 0,
    prior: 0,
    delta: 0,
    pctChange: 0,
    direction: "up_is_good",
    sentiment: "neutral",
    isPrimaryDriver: false,
    children,
    ...(rootDelta === null
      ? {}
      : {
          attribution: {
            delta: rootDelta,
            rootDelta,
            shareOfParent: null,
            impactShare: null,
            pp: null,
            childPctChange: null,
            sentiment: "neutral",
            operator: "+",
            mode: "variance",
          },
        }),
    ...extra,
  };
}

function root(delta: number | null, children: readonly ResolvedDriverNode[]): ResolvedDriverNode {
  return { ...node("root", null, children), depth: 0, delta };
}

describe("driver tree waterfall", () => {
  it("runs increases from biggest to smallest, then decreases from smallest to biggest, then the net change", () => {
    const steps = waterfallSteps(
      root(180, [
        node("ship", -2),
        node("price", 0, [node("gross", 240), node("discount", 141), node("refund", 1)]),
        node("units", -221),
        node("other", 21, [], { isSynthetic: true }),
      ]),
    );
    expect(steps?.map((step) => [step.label, step.value, step.start, step.end])).toEqual([
      ["Label gross", 240, 0, 240],
      ["Label discount", 141, 240, 381],
      ["Not attributed", 21, 381, 402],
      ["Label refund", 1, 402, 403],
      ["Label ship", -2, 403, 401],
      ["Label units", -221, 401, 180],
      ["Net change", 180, 0, 180],
    ]);
    expect(steps?.at(-1)?.kind).toBe("total");
    expect(steps?.[0]).toMatchObject({ kind: "driver", nodeId: "gross" });
  });

  it("adds what the drivers leave unexplained, so the bars still land on the net change", () => {
    const steps = waterfallSteps(root(100, [node("a", 70), node("b", 10)]));
    expect(steps?.map((step) => [step.label, step.kind, step.value])).toEqual([
      ["Label a", "driver", 70],
      ["Not attributed", "unattributed", 20],
      ["Label b", "driver", 10],
      ["Net change", "total", 100],
    ]);
  });

  it("keeps the largest drivers and rolls the rest into one bar", () => {
    const leaves = [50, 40, 30, -20, 5, 4, -3, 2].map((value, index) =>
      node(`n${String(index)}`, value),
    );
    const steps = waterfallSteps(root(108, leaves), 4);
    expect(steps?.map((step) => [step.label, step.value])).toEqual([
      ["Label n0", 50],
      ["Label n1", 40],
      ["Label n2", 30],
      ["4 smaller drivers", 8],
      ["Label n3", -20],
      ["Net change", 108],
    ]);
  });

  it("draws nothing without a comparison or with fewer than two drivers", () => {
    expect(waterfallSteps(root(null, [node("a", 1), node("b", 2)]))).toBeUndefined();
    expect(waterfallSteps(root(5, [node("a", 5)]))).toBeUndefined();
    expect(waterfallSteps(root(5, []))).toBeUndefined();
  });
});
