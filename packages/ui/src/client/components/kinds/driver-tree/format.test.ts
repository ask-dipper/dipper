import type { Column, NumberFormat, ResolvedDriverNode } from "@dipper/core/browser";
import { describe, expect, it } from "vitest";
import {
  edgePillContent,
  formatCardPriorValue,
  formatNodeExactValue,
  formatNodeValue,
  formatRootDelta,
  formatRootExactDelta,
  formatSignedDelta,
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
    const priceChild = makeNode({
      depth: 1,
      formatKind: "currency",
      isPrimaryDriver: true,
      attribution: {
        delta: -16.52,
        isEstimated: true,
        shareOfParent: null,
        impactShare: 0.96,
        pp: -0.065,
        childPctChange: -0.097,
        sentiment: "bad",
        operator: "~",
        mode: "directional",
      },
    });
    expect(edgePillContent(aovParent, priceChild)).toEqual({
      label: "-$16.52",
      sentiment: "bad",
      emphasized: true,
    });

    const unitsChild = makeNode({
      depth: 1,
      formatKind: "number",
      attribution: {
        delta: -0.802,
        isEstimated: true,
        shareOfParent: null,
        impactShare: 0.04,
        pp: -0.003,
        childPctChange: -0.003,
        sentiment: "bad",
        operator: "~",
        mode: "directional",
      },
    });
    expect(edgePillContent(aovParent, unitsChild)).toEqual({
      label: "-$0.80",
      sentiment: "bad",
      emphasized: false,
    });

    const shareChild = makeNode({
      depth: 1,
      formatKind: "currency",
      attribution: {
        delta: null,
        shareOfParent: 0.65,
        impactShare: null,
        pp: null,
        childPctChange: null,
        sentiment: "neutral",
        operator: "+",
        mode: "share",
      },
    });
    expect(edgePillContent(revParent, shareChild)).toEqual({
      label: "65%",
      sentiment: "neutral",
      emphasized: false,
    });
  });

  it("keeps the minus sign on share pills under a signed_sum parent", () => {
    const netSalesParent = makeNode({
      formatKind: "currency",
      current: 100_000,
      prior: null,
      delta: null,
      pctChange: null,
      node: { id: "net_sales", dataset: "ds", field: "m.val", relation: "signed_sum" },
    });
    const shareNode = (shareOfParent: number, operator: "+" | "-") =>
      makeNode({
        depth: 1,
        formatKind: "currency",
        prior: null,
        delta: null,
        pctChange: null,
        attribution: {
          delta: null,
          shareOfParent,
          impactShare: null,
          pp: null,
          childPctChange: null,
          sentiment: "neutral",
          operator,
          mode: "share",
        },
      });

    expect(edgePillContent(netSalesParent, shareNode(1.22, "+"))).toEqual({
      label: "122%",
      sentiment: "neutral",
      emphasized: false,
    });
    expect(edgePillContent(netSalesParent, shareNode(-0.15, "-"))).toEqual({
      label: "-15%",
      sentiment: "neutral",
      emphasized: false,
    });
    expect(edgePillContent(netSalesParent, shareNode(-0.07, "-"))).toEqual({
      label: "-7%",
      sentiment: "neutral",
      emphasized: false,
    });
    expect(edgePillContent(netSalesParent, shareNode(-0.004, "-"))).toEqual({
      label: "0%",
      sentiment: "neutral",
      emphasized: false,
    });
  });

  it("rounds edge pills to whole numbers for count-like parents unless decimals are set", () => {
    const productChild = (delta: number) =>
      makeNode({
        depth: 1,
        formatKind: "number",
        attribution: {
          delta,
          shareOfParent: null,
          impactShare: 0.05,
          pp: -0.01,
          childPctChange: -0.01,
          sentiment: "bad",
          operator: "×",
          mode: "variance",
        },
      });

    for (const aggType of ["sum", "count", "countDistinct", "count_distinct"]) {
      const unitsParent = makeNode({
        formatKind: "number",
        aggType,
        current: 5_000,
        prior: 3_788,
        node: { id: "gross_units", dataset: "ds", field: "sales.gross_units", relation: "product" },
      });

      expect(edgePillContent(unitsParent, productChild(-72.44))?.label).toBe("-72");
      expect(edgePillContent(unitsParent, productChild(1_284.44))?.label).toBe("+1.3K");
      expect(edgePillContent(unitsParent, productChild(-0.3))?.label).toBe("0");
      expect(formatSignedDelta(-72.44, unitsParent.column, unitsParent.format)).toBe("-72.44");
    }

    const explicitDecimalsParent = makeNode({
      formatKind: "number",
      aggType: "sum",
      nodeFormat: { decimals: 2 },
      node: { id: "gross_units", dataset: "ds", field: "sales.gross_units", relation: "product" },
    });
    expect(edgePillContent(explicitDecimalsParent, productChild(-72.44))?.label).toBe("-72.44");

    const avgParent = makeNode({
      formatKind: "number",
      aggType: "avg",
      node: { id: "units_per_order", dataset: "ds", field: "sales.units_per_order" },
    });
    expect(edgePillContent(avgParent, productChild(-0.35))?.label).toBe("-0.35");

    const currencyParent = makeNode({
      formatKind: "currency",
      aggType: "sum",
      node: { id: "net_revenue", dataset: "ds", field: "sales.net_revenue", relation: "product" },
    });
    expect(edgePillContent(currencyParent, productChild(-72.44))?.label).toBe("-$72.44");
  });

  it("uses root units by default for currency roots, marks directional as ≈, and colors by root share", () => {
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

    const directionalChild = makeNode({
      depth: 2,
      formatKind: "number",
      attribution: {
        delta: -0.04,
        rootDelta: -6_500,
        rootImpactShare: 0.35,
        rootSentiment: "bad",
        isRootEstimated: true,
        shareOfParent: null,
        impactShare: 0.5,
        pp: -0.02,
        childPctChange: -0.02,
        sentiment: "bad",
        operator: "~",
        mode: "directional",
      },
    });
    expect(edgePillContent(unitsParent, directionalChild, { root: currencyRoot })).toEqual({
      label: "≈-$6.5K",
      sentiment: "bad",
      emphasized: true,
    });

    expect(formatCardPriorValue(makeNode({ prior: 2_850, formatKind: "number" }))).toBe("2,850");
    expect(formatCardPriorValue(makeNode({ prior: 70_100, formatKind: "currency" }))).toBe(
      "$70.1K",
    );
    expect(formatCardPriorValue(makeNode({ prior: null, formatKind: "currency" }))).toBeUndefined();
  });
});
