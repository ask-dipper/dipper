import type { Column, NumberFormat, ResolvedDriverNode } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import {
  cardImpact,
  edgePillContent,
  formatCardPriorValue,
  formatNodeExactValue,
  formatNodeValue,
  formatRootDelta,
  formatRootExactDelta,
  resolvedImpactUnits,
} from "./format.ts";

function makeNode(
  overrides: Partial<ResolvedDriverNode> & {
    readonly formatKind?: "currency" | "number" | "percent";
    readonly aggType?: string;
    readonly nodeFormat?: NumberFormat;
  } = {},
): ResolvedDriverNode {
  const { formatKind = "currency", aggType, nodeFormat, ...rest } = overrides;
  const column: Column = {
    name: "m.val",
    title: "Metric",
    type: "number",
    format: formatKind,
    ...(aggType === undefined ? {} : { aggType }),
  };
  return {
    id: "n",
    node: { id: "n", dataset: "ds", field: "m.val" },
    depth: 0,
    status: "ready",
    current: 0,
    prior: 0,
    delta: 0,
    pctChange: 0,
    column,
    format: nodeFormat,
    direction: "up_is_good",
    sentiment: "neutral",
    isPrimaryDriver: false,
    children: [],
    ...rest,
  };
}

describe("driver-tree formatting", () => {
  it("auto-compacts node values at 10K and up while keeping exact values for hover", () => {
    const rev = makeNode({ current: 66_316_568, formatKind: "currency" });
    expect(formatNodeValue(rev)).toBe("$66.3M");
    expect(formatNodeExactValue(rev)).toBe("$66,316,568");

    const orders = makeNode({ current: 281_201, formatKind: "number" });
    expect(formatNodeValue(orders)).toBe("281.2K");
    expect(formatNodeExactValue(orders)).toBe("281,201");

    const smallOrders = makeNode({ current: 1_481, formatKind: "number" });
    expect(formatNodeValue(smallOrders)).toBe("1,481");
    expect(formatNodeExactValue(smallOrders)).toBeUndefined();

    const aov = makeNode({
      current: 235.83,
      formatKind: "currency",
      nodeFormat: { decimals: 2 },
    });
    expect(formatNodeValue(aov)).toBe("$235.83");
    expect(formatNodeExactValue(aov)).toBeUndefined();

    const smallCurrency = makeNode({ current: 75.5, formatKind: "currency" });
    expect(formatNodeValue(smallCurrency)).toBe("$75.50");
    expect(formatNodeExactValue(smallCurrency)).toBeUndefined();

    const optedOut = makeNode({
      current: 66_316_568,
      formatKind: "currency",
      nodeFormat: { compact: false },
    });
    expect(formatNodeValue(optedOut)).toBe("$66,316,568");
    expect(formatNodeExactValue(optedOut)).toBeUndefined();

    const pct = makeNode({ current: 125.4, formatKind: "percent" });
    expect(formatNodeValue(pct)).toBe("12,540%");
    expect(formatNodeExactValue(pct)).toBeUndefined();
  });

  it("auto-compacts root delta at 10K and up", () => {
    const big = makeNode({ delta: 55_330_652, formatKind: "currency" });
    expect(formatRootDelta(big)).toBe("+$55.3M");
    expect(formatRootExactDelta(big)).toBe("+$55,330,652");

    const medium = makeNode({ delta: 14_200, formatKind: "currency" });
    expect(formatRootDelta(medium)).toBe("+$14.2K");
    expect(formatRootExactDelta(medium)).toBe("+$14,200");

    const small = makeNode({ delta: 450, formatKind: "currency" });
    expect(formatRootDelta(small)).toBe("+$450");
    expect(formatRootExactDelta(small)).toBeUndefined();
  });

  it("formats edge pills without pp, compacts from 1K with max 1 decimal, and preserves small currency decimals", () => {
    const ordersParent = makeNode({ formatKind: "number", current: 281_201, prior: 42_349 });
    const ecomChild = makeNode({
      depth: 1,
      formatKind: "number",
      isPrimaryDriver: true,
      attribution: {
        delta: 237_720,
        shareOfParent: 0.99,
        impactShare: 0.99,
        pp: 5.61,
        childPctChange: 5.66,
        sentiment: "good",
        operator: "+",
        mode: "variance",
      },
    });
    expect(edgePillContent(ordersParent, ecomChild)).toEqual({
      label: "+237.7K",
      sentiment: "good",
      emphasized: true,
    });

    const posChild = makeNode({
      depth: 1,
      formatKind: "number",
      attribution: {
        delta: 1_140,
        shareOfParent: 0.01,
        impactShare: 0.01,
        pp: 0.027,
        childPctChange: 3.31,
        sentiment: "good",
        operator: "+",
        mode: "variance",
      },
    });
    expect(edgePillContent(ordersParent, posChild)?.label).toBe("+1.1K");

    const revParent = makeNode({ formatKind: "currency", current: 66_316_568, prior: 10_985_916 });
    const revChild = makeNode({
      depth: 1,
      formatKind: "currency",
      attribution: {
        delta: 59_100_000,
        shareOfParent: null,
        impactShare: 0.94,
        pp: 5.38,
        childPctChange: 5.64,
        sentiment: "good",
        operator: "×",
        mode: "variance",
      },
    });
    expect(edgePillContent(revParent, revChild)?.label).toBe("+$59.1M");

    const aovParent = makeNode({ formatKind: "currency", current: 229.06, prior: 253.78 });
    const relatedChild = makeNode({
      depth: 1,
      formatKind: "number",
      isPrimaryDriver: true,
      attribution: {
        delta: null,
        rootDelta: null,
        shareOfParent: null,
        impactShare: null,
        pp: null,
        childPctChange: -0.003,
        sentiment: "neutral",
        operator: "~",
        mode: "directional",
      },
    });
    // A directional driver has no arithmetic to its parent, so its pill carries no amount.
    const noAmount = { label: "~", sentiment: "neutral", emphasized: false } as const;
    expect(edgePillContent(aovParent, relatedChild)).toEqual(noAmount);
    expect(edgePillContent(aovParent, relatedChild, { root: aovParent })).toEqual(noAmount);
  });

  it("uses root units by default for currency roots, colors by root share, and falls back to parent units below a directional node", () => {
    const currencyRoot = makeNode({
      formatKind: "currency",
      current: 88_900,
      prior: 70_100,
      delta: 18_800,
    });
    const pctRoot = makeNode({ formatKind: "percent", current: 0.042, prior: 0.038, delta: 0.004 });
    expect(resolvedImpactUnits(currencyRoot)).toBe("root");
    expect(resolvedImpactUnits(currencyRoot, "parent")).toBe("parent");
    expect(resolvedImpactUnits(pctRoot)).toBe("parent");
    expect(resolvedImpactUnits(pctRoot, "root")).toBe("root");

    const unitsParent = makeNode({ depth: 1, formatKind: "number", current: 1.96, prior: 2.0 });
    const tinyDeepChild = makeNode({
      depth: 2,
      formatKind: "number",
      isPrimaryDriver: true,
      attribution: {
        delta: -0.02,
        rootDelta: -1_700,
        rootImpactShare: 0.09,
        rootSentiment: "bad",
        shareOfParent: null,
        impactShare: 0.9,
        pp: -0.01,
        childPctChange: -0.01,
        sentiment: "bad",
        operator: "+",
        mode: "variance",
      },
    });
    // Tiny deep node (9% of root change) stays unemphasized even though impactShare is 90% and isPrimaryDriver is true
    expect(edgePillContent(unitsParent, tinyDeepChild, { root: currencyRoot })).toEqual({
      label: "-$1.7K",
      sentiment: "bad",
      emphasized: false,
    });
    // Per-parent override restores parent-unit label and emphasis
    expect(
      edgePillContent(unitsParent, tinyDeepChild, { root: currencyRoot, impactUnits: "parent" }),
    ).toEqual({
      label: "-0.02",
      sentiment: "bad",
      emphasized: true,
    });

    const belowDirectional = makeNode({
      depth: 3,
      formatKind: "number",
      attribution: {
        delta: -0.04,
        rootDelta: null,
        rootImpactShare: null,
        shareOfParent: null,
        impactShare: 0.5,
        pp: -0.02,
        childPctChange: -0.02,
        sentiment: "bad",
        operator: "+",
        mode: "variance",
      },
    });
    expect(edgePillContent(unitsParent, belowDirectional, { root: currencyRoot })).toEqual({
      label: "-0.04",
      sentiment: "bad",
      emphasized: true,
    });

    expect(formatCardPriorValue(makeNode({ prior: 2_850, formatKind: "number" }))).toBe("2,850");
    expect(formatCardPriorValue(makeNode({ prior: 70_100, formatKind: "currency" }))).toBe(
      "$70.1K",
    );
    expect(formatCardPriorValue(makeNode({ prior: null, formatKind: "currency" }))).toBeUndefined();
  });

  it("gives a card its contribution, a bar share comparable across the tree, and steps back tiny ones", () => {
    const root = makeNode({
      formatKind: "currency",
      current: 88_900,
      prior: 70_100,
      delta: 18_800,
    });
    const parent = makeNode({ depth: 1, formatKind: "number", current: 1.96, prior: 2.0 });
    const attribution = {
      delta: -0.02,
      rootDelta: -1_700,
      rootImpactShare: 0.09,
      rootSentiment: "bad",
      shareOfParent: null,
      impactShare: 0.9,
      pp: -0.01,
      childPctChange: -0.01,
      sentiment: "bad",
      operator: "+",
      mode: "variance",
    } as const;
    const child = makeNode({ depth: 2, formatKind: "number", attribution });
    // In the root's units the bar is the share of the root's change; in the parent's, of its siblings'.
    expect(cardImpact(parent, child, { root })).toMatchObject({
      label: "-$1.7K",
      share: 0.09,
      negligible: false,
    });
    expect(cardImpact(parent, child, { root, impactUnits: "parent" })).toMatchObject({
      label: "-0.02",
      share: 0.9,
    });
    const tiny = makeNode({
      depth: 2,
      attribution: { ...attribution, rootDelta: -90, rootImpactShare: 0.005 },
    });
    expect(cardImpact(parent, tiny, { root })).toMatchObject({
      label: "-$90.00",
      negligible: true,
    });

    const related = makeNode({
      depth: 2,
      attribution: { ...attribution, delta: null, rootDelta: null, mode: "directional" },
    });
    expect(cardImpact(parent, related, { root })).toBeUndefined();

    const share = makeNode({
      depth: 1,
      attribution: { ...attribution, delta: null, shareOfParent: 0.7, mode: "share" },
    });
    expect(cardImpact(parent, share)).toMatchObject({
      label: "70%",
      share: 0.7,
      negligible: false,
    });
  });
});
