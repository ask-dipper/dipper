// Human-readable number, delta, share, and period formatting for driver tree nodes and edges.
import {
  styleOf,
  type Column,
  type DriverImpactUnits,
  type NumberFormat,
  type ResolvedDriverNode,
} from "@dipper/core/browser";
import { formatNumber, formatSingle } from "../../../data/format.ts";

const NODE_AUTO_COMPACT_FROM = 10_000;
const EDGE_AUTO_COMPACT_FROM = 1_000;
const COUNT_AGG_TYPES = new Set([
  "sum",
  "count",
  "countDistinct",
  "countDistinctApprox",
  "count_distinct",
  "count_distinct_approx",
]);

export function formatWithFormat(value: number, column?: Column, set?: NumberFormat): string {
  if (column !== undefined) {
    return formatSingle(value, column, set);
  }
  return formatNumber(value, "number", set);
}

function compactOverride(set: NumberFormat | undefined, compact: boolean): NumberFormat {
  return set?.style === undefined ? { compact } : { style: set.style, compact };
}

function isAutoCompacted(
  value: number,
  column?: Column,
  set?: NumberFormat,
  threshold = NODE_AUTO_COMPACT_FROM,
): boolean {
  if (set?.compact !== undefined) {
    return false;
  }
  const style = set?.style ?? styleOf(column?.format);
  return style !== "percent" && Math.abs(value) >= threshold;
}

function autoCompactSet(
  value: number,
  column: Column | undefined,
  set: NumberFormat | undefined,
  threshold: number,
): NumberFormat | undefined {
  if (set?.compact === false) {
    return set;
  }
  if (set?.compact === true) {
    return Math.abs(value) < EDGE_AUTO_COMPACT_FROM && set.decimals === undefined
      ? compactOverride(set, false)
      : set;
  }
  if (isAutoCompacted(value, column, set, threshold)) {
    return compactOverride(set, true);
  }
  return set;
}

/** An amount as a card writes it, shortened when large, with the full amount when it was. */
export function cardAmount(
  { column, format }: ResolvedDriverNode,
  value: number | null,
  write = formatWithFormat,
): { readonly text: string; readonly exact?: string | undefined } | undefined {
  if (value === null) {
    return undefined;
  }
  return {
    text: write(value, column, autoCompactSet(value, column, format, NODE_AUTO_COMPACT_FROM)),
    exact: isAutoCompacted(value, column, format) ? write(value, column, format) : undefined,
  };
}

export function resolvedImpactUnits(
  root: ResolvedDriverNode,
  impactUnits?: DriverImpactUnits,
): DriverImpactUnits {
  if (impactUnits !== undefined) {
    return impactUnits;
  }
  const rootStyle = root.format?.style ?? styleOf(root.column?.format);
  return rootStyle === "currency" ? "root" : "parent";
}

export function formatSignedDelta(value: number, column?: Column, set?: NumberFormat): string {
  const abs = formatWithFormat(Math.abs(value), column, set);
  if (Math.abs(value) <= 1e-12 || abs === formatWithFormat(0, column, set)) {
    return abs;
  }
  return value > 0 ? `+${abs}` : `-${abs}`;
}

function isCountLike(column?: Column, set?: NumberFormat): boolean {
  const style = set?.style ?? styleOf(column?.format);
  return style === "number" && COUNT_AGG_TYPES.has(column?.aggType ?? "");
}

function edgeDeltaFormat(
  value: number,
  column: Column | undefined,
  set: NumberFormat | undefined,
): NumberFormat | undefined {
  const effective = autoCompactSet(value, column, set, EDGE_AUTO_COMPACT_FROM);
  if (effective?.compact === true || set?.decimals !== undefined || !isCountLike(column, set)) {
    return effective;
  }
  return { ...effective, decimals: 0 };
}

/** A contribution to a node's change, written as the node's own amounts are. */
export function formatImpact(value: number, { column, format }: ResolvedDriverNode): string {
  return formatSignedDelta(value, column, edgeDeltaFormat(value, column, format));
}

export function formatPctBadge(pct: number): string {
  const absPct = Math.abs(pct) * 100;
  const formatted = absPct >= 100 ? Math.round(absPct).toString() : absPct.toFixed(1);
  return `${formatted}%`;
}

function formatSharePct(share: number): string {
  const pct = Math.round(share * 100);
  return `${String(pct === 0 ? 0 : pct)}%`;
}

/** What a node's card says it contributed, and how its connector stands out. */
export interface CardImpact {
  readonly label: string;
  /** How much of the bar to fill, where 1 or more is all of it, or null when there is nothing to compare against. */
  readonly share: number | null;
  readonly sentiment: "good" | "bad" | "neutral";
  readonly emphasized: boolean;
  /** True when the driver moved the result so little that its card can step back. */
  readonly negligible: boolean;
}

const SIGNIFICANT_SHARE = 0.2;
const NEGLIGIBLE_SHARE = 0.02;

type Attribution = NonNullable<ResolvedDriverNode["attribution"]>;

/** The node's share of its parent, when there is no comparison to show a change from. */
function shareImpact(share: number): CardImpact {
  return {
    label: formatSharePct(share),
    share: Math.abs(share),
    sentiment: "neutral",
    emphasized: false,
    negligible: false,
  };
}

/** The part in the root's change, in the root's units. */
function rootImpact(root: ResolvedDriverNode, attr: Attribution, delta: number) {
  const share = attr.rootImpactShare ?? 0;
  return {
    label: formatImpact(delta, root),
    share: attr.rootImpactShare ?? attr.impactShare,
    sentiment: attr.rootSentiment,
    significant: share >= SIGNIFICANT_SHARE,
  };
}

/** The part in the parent's change, in the parent's units. */
function parentImpact(parent: ResolvedDriverNode, child: ResolvedDriverNode, attr: Attribution) {
  const { delta, impactShare, sentiment } = attr;
  const significant = child.isPrimaryDriver || (impactShare ?? 0) >= SIGNIFICANT_SHARE;
  return delta === null
    ? undefined
    : { label: formatImpact(delta, parent), share: impactShare, sentiment, significant };
}

interface ImpactOptions {
  readonly root: ResolvedDriverNode;
  readonly impactUnits?: DriverImpactUnits | undefined;
}

/**
 * A node's part in the change, in the root's units or its parent's, as the tree asks. Below a
 * directional node nothing carries to the root, so the parent's units stand in. Without a
 * comparison it is the node's share of its parent.
 */
export function cardImpact(
  parent: ResolvedDriverNode,
  child: ResolvedDriverNode,
  { root, impactUnits }: ImpactOptions,
): CardImpact | undefined {
  const attr = child.attribution;
  if (attr === undefined || child.status !== "ready") {
    return undefined;
  }
  if (attr.mode === "share") {
    return attr.shareOfParent === null ? undefined : shareImpact(attr.shareOfParent);
  }
  const rootDelta = resolvedImpactUnits(root, impactUnits) === "root" ? attr.rootDelta : null;
  const impact =
    rootDelta === null ? parentImpact(parent, child, attr) : rootImpact(root, attr, rootDelta);
  return impact && changeImpact(child, impact);
}

function changeImpact(
  { isSynthetic }: ResolvedDriverNode,
  { label, share, sentiment, significant }: ReturnType<typeof rootImpact>,
): CardImpact {
  return {
    label,
    share: share === null ? null : Math.min(1, share),
    sentiment,
    emphasized: significant && sentiment !== "neutral",
    negligible: isSynthetic !== true && share !== null && share < NEGLIGIBLE_SHARE,
  };
}
