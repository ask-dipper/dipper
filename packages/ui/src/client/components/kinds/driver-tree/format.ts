// Human-readable number, delta, share, and period formatting for driver tree nodes and edges.
import type { Column, NumberFormat, ResolvedDriverNode } from "@dipper/core/browser";
import { formatNumber, formatSingle } from "../../../data/format.ts";

export function nodeTitle(node: ResolvedDriverNode): string {
  return node.node.label ?? node.column?.shortTitle ?? node.column?.title ?? node.id;
}

function formatWithFormat(value: number, column?: Column, set?: NumberFormat): string {
  if (column !== undefined) {
    return formatSingle(value, column, set);
  }
  return formatNumber(value, "number", set);
}

export function formatNodeValue(node: ResolvedDriverNode): string {
  return node.current === null ? "–" : formatWithFormat(node.current, node.column, node.format);
}

export function formatPriorValue(node: ResolvedDriverNode): string {
  return node.prior === null ? "–" : formatWithFormat(node.prior, node.column, node.format);
}

export function formatSignedDelta(value: number, column?: Column, set?: NumberFormat): string {
  const abs = formatWithFormat(Math.abs(value), column, set);
  if (value > 0) {
    return `+${abs}`;
  }
  if (value < 0) {
    return `-${abs}`;
  }
  return abs;
}

function compactSet(set?: NumberFormat): NumberFormat {
  return set?.compact === undefined ? { ...set, compact: true } : set;
}

function formatEdgeDelta(value: number, column?: Column, set?: NumberFormat): string {
  return formatSignedDelta(value, column, compactSet(set));
}

export function formatPctBadge(pct: number | null): string {
  if (pct === null) {
    return "–";
  }
  const absPct = Math.abs(pct) * 100;
  const formatted = absPct >= 100 ? Math.round(absPct).toString() : absPct.toFixed(1);
  return `${formatted}%`;
}

function formatSignedPp(pp: number): string {
  const points = pp * 100;
  const abs =
    Math.abs(points) >= 10 ? Math.round(Math.abs(points)).toString() : Math.abs(points).toFixed(1);
  const sign = points > 0 ? "+" : points < 0 ? "-" : "";
  return `${sign}${abs}pp`;
}

function formatSharePct(share: number): string {
  return `${String(Math.round(Math.abs(share) * 100))}%`;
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
  const source = attr.mode === "directional" ? child : parent;
  const parts = [formatEdgeDelta(attr.delta, source.column, source.format)];
  if (attr.pp !== null && attr.mode !== "directional") {
    parts.push(formatSignedPp(attr.pp));
  }
  const significant =
    child.isPrimaryDriver || (attr.impactShare !== null && attr.impactShare >= 0.2);
  return {
    label: parts.join(" · "),
    sentiment: attr.sentiment,
    emphasized: significant && attr.sentiment !== "neutral",
  };
}

export function edgePillContent(
  parent: ResolvedDriverNode,
  child: ResolvedDriverNode,
): EdgePillContent | undefined {
  const attr = child.attribution;
  if (attr === undefined || child.status !== "ready") {
    return undefined;
  }
  if (attr.mode === "share") {
    return sharePill(attr.shareOfParent);
  }
  return varianceEdgePill(parent, child, attr);
}
