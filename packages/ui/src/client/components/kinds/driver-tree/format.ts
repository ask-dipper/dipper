// Human-readable number, delta, share, and period formatting for driver tree nodes and edges.
import {
  styleOf,
  type Column,
  type DriverImpactUnits,
  type NumberFormat,
  type ResolvedDriverNode,
} from "@dipper/core/browser";
import { columnLabel, formatNumber, formatSingle } from "../../../data/format.ts";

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

export function nodeTitle(node: ResolvedDriverNode): string {
  return node.node.label ?? (node.column ? columnLabel(node.column) : node.id);
}

function formatWithFormat(value: number, column?: Column, set?: NumberFormat): string {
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

export function formatNodeValue(node: ResolvedDriverNode): string {
  if (node.current === null) {
    return "–";
  }
  const set = autoCompactSet(node.current, node.column, node.format, NODE_AUTO_COMPACT_FROM);
  return formatWithFormat(node.current, node.column, set);
}

export function formatNodeExactValue(node: ResolvedDriverNode): string | undefined {
  if (node.current === null || !isAutoCompacted(node.current, node.column, node.format)) {
    return undefined;
  }
  return formatWithFormat(node.current, node.column, node.format);
}

export function formatPriorValue(node: ResolvedDriverNode): string {
  return node.prior === null ? "–" : formatWithFormat(node.prior, node.column, node.format);
}

export function formatCardPriorValue(node: ResolvedDriverNode): string | undefined {
  if (node.prior === null) {
    return undefined;
  }
  const set = autoCompactSet(node.prior, node.column, node.format, NODE_AUTO_COMPACT_FROM);
  return formatWithFormat(node.prior, node.column, set);
}

export function formatCardExactPriorValue(node: ResolvedDriverNode): string | undefined {
  if (node.prior === null || !isAutoCompacted(node.prior, node.column, node.format)) {
    return undefined;
  }
  return formatWithFormat(node.prior, node.column, node.format);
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

export function formatRootDelta(node: ResolvedDriverNode): string | undefined {
  if (node.delta === null) {
    return undefined;
  }
  const set = autoCompactSet(node.delta, node.column, node.format, NODE_AUTO_COMPACT_FROM);
  return formatSignedDelta(node.delta, node.column, set);
}

export function formatRootExactDelta(node: ResolvedDriverNode): string | undefined {
  if (node.delta === null || !isAutoCompacted(node.delta, node.column, node.format)) {
    return undefined;
  }
  return formatSignedDelta(node.delta, node.column, node.format);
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

function formatEdgeDelta(value: number, column?: Column, set?: NumberFormat): string {
  return formatSignedDelta(value, column, edgeDeltaFormat(value, column, set));
}

/** A contribution to the root's change, written as the root's own amounts are. */
export function formatImpact(value: number, root: ResolvedDriverNode): string {
  return formatEdgeDelta(value, root.column, root.format);
}

export function formatPctBadge(pct: number | null): string {
  if (pct === null) {
    return "–";
  }
  const absPct = Math.abs(pct) * 100;
  const formatted = absPct >= 100 ? Math.round(absPct).toString() : absPct.toFixed(1);
  return `${formatted}%`;
}

function formatSharePct(share: number): string {
  const pct = Math.round(share * 100);
  return `${String(pct === 0 ? 0 : pct)}%`;
}

export interface EdgePillContent {
  readonly label: string;
  readonly sentiment: "good" | "bad" | "neutral";
  readonly emphasized: boolean;
}

function sharePill(share: number | null): EdgePillContent | undefined {
  if (share === null) {
    return undefined;
  }
  return { label: formatSharePct(share), sentiment: "neutral", emphasized: false };
}

export interface EdgePillOptions {
  readonly root?: ResolvedDriverNode | undefined;
  readonly impactUnits?: DriverImpactUnits | undefined;
}

function rootVarianceEdgePill(
  root: ResolvedDriverNode,
  attr: NonNullable<ResolvedDriverNode["attribution"]>,
): EdgePillContent | undefined {
  const rootDelta = attr.rootDelta ?? null;
  if (rootDelta === null) {
    return undefined;
  }
  const sentiment = attr.rootSentiment ?? attr.sentiment;
  const significant =
    attr.rootImpactShare !== null &&
    attr.rootImpactShare !== undefined &&
    attr.rootImpactShare >= 0.2;
  return {
    label: formatEdgeDelta(rootDelta, root.column, root.format),
    sentiment,
    emphasized: significant && sentiment !== "neutral",
  };
}

function varianceEdgePill(
  parent: ResolvedDriverNode,
  child: ResolvedDriverNode,
  attr: NonNullable<ResolvedDriverNode["attribution"]>,
): EdgePillContent | undefined {
  if (attr.delta === null) {
    return attr.mode === "directional"
      ? { label: "~", sentiment: "neutral", emphasized: false }
      : undefined;
  }
  const significant =
    child.isPrimaryDriver || (attr.impactShare !== null && attr.impactShare >= 0.2);
  return {
    label: formatEdgeDelta(attr.delta, parent.column, parent.format),
    sentiment: attr.sentiment,
    emphasized: significant && attr.sentiment !== "neutral",
  };
}

export function edgePillContent(
  parent: ResolvedDriverNode,
  child: ResolvedDriverNode,
  options?: EdgePillOptions,
): EdgePillContent | undefined {
  const attr = child.attribution;
  if (attr === undefined || child.status !== "ready") {
    return undefined;
  }
  if (attr.mode === "share") {
    return sharePill(attr.shareOfParent);
  }
  if (
    options?.root !== undefined &&
    resolvedImpactUnits(options.root, options.impactUnits) === "root"
  ) {
    // Below a directional node nothing carries to the root, so a pill falls back to its parent's units.
    return rootVarianceEdgePill(options.root, attr) ?? varianceEdgePill(parent, child, attr);
  }
  return varianceEdgePill(parent, child, attr);
}

export interface CardImpact {
  readonly label: string;
  /** How much of the bar to fill, from 0 to 1, or null when there is nothing to compare against. */
  readonly share: number | null;
  readonly sentiment: "good" | "bad" | "neutral";
  readonly emphasized: boolean;
  /** True when the driver moved the result so little that its card can step back. */
  readonly negligible: boolean;
}

const NEGLIGIBLE_SHARE = 0.02;

function impactShare(
  attr: NonNullable<ResolvedDriverNode["attribution"]>,
  inRootUnits: boolean,
): number | null {
  if (attr.mode === "share") {
    return attr.shareOfParent === null ? null : Math.abs(attr.shareOfParent);
  }
  const rootShare = inRootUnits ? (attr.rootImpactShare ?? null) : null;
  return rootShare ?? attr.impactShare;
}

function isRootUnits(options: EdgePillOptions | undefined): boolean {
  return (
    options?.root !== undefined && resolvedImpactUnits(options.root, options.impactUnits) === "root"
  );
}

/** What a node's card says it contributed: the amount, and how full to draw its bar. */
export function cardImpact(
  parent: ResolvedDriverNode,
  child: ResolvedDriverNode,
  options?: EdgePillOptions,
): CardImpact | undefined {
  const attr = child.attribution;
  const pill = edgePillContent(parent, child, options);
  if (attr === undefined || pill === undefined) {
    return undefined;
  }
  if (attr.mode === "share") {
    return { ...pill, share: impactShare(attr, false), negligible: false };
  }
  if (attr.delta === null) {
    return undefined;
  }
  const share = impactShare(attr, isRootUnits(options));
  return {
    ...pill,
    share: share === null ? null : Math.min(1, share),
    negligible: child.isSynthetic !== true && share !== null && share < NEGLIGIBLE_SHARE,
  };
}
