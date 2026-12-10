// Deterministic left-to-right tree layout for Variant B connector-attribution driver trees.
import type { ResolvedDriverNode } from "@dipper/core/browser";

export interface LayoutMetrics {
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly columnGap: number;
  readonly siblingGap: number;
  readonly branchGap: number;
  readonly padding: number;
}

const LAYOUT_METRICS: LayoutMetrics = {
  cardWidth: 256,
  cardHeight: 128,
  columnGap: 104,
  siblingGap: 14,
  branchGap: 24,
  padding: 40,
};

interface PositionedNode {
  readonly node: ResolvedDriverNode;
  readonly parent?: ResolvedDriverNode | undefined;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PositionedEdge {
  readonly id: string;
  readonly parent: ResolvedDriverNode;
  readonly child: ResolvedDriverNode;
  readonly fromX: number;
  readonly fromY: number;
  readonly trunkX: number;
  readonly toX: number;
  readonly toY: number;
  readonly path: string;
  readonly labelX: number;
  readonly labelY: number;
}

export type JunctionOperator = "+" | "-" | "×" | "÷" | "ƒ" | "~";

interface PositionedJunction {
  readonly id: string;
  readonly parent: ResolvedDriverNode;
  readonly x: number;
  readonly y: number;
  readonly stemPath: string;
  readonly operator: JunctionOperator;
}

export interface TreeLayout {
  readonly nodes: readonly PositionedNode[];
  readonly edges: readonly PositionedEdge[];
  readonly junctions: readonly PositionedJunction[];
  readonly bounds: { readonly width: number; readonly height: number };
}

function cubicPoint(coords: readonly [number, number, number, number], t: number): number {
  const [p0, p1, p2, p3] = coords;
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function junctionOperator(node: ResolvedDriverNode): JunctionOperator {
  const relation = node.node.relation ?? "sum";
  if (relation === "product") {
    return "×";
  }
  if (relation === "quotient") {
    return "÷";
  }
  if (relation === "formula") {
    return "ƒ";
  }
  if (relation === "directional") {
    return "~";
  }
  if (relation === "signed_sum" && node.children.some((child) => child.node.sign === "subtract")) {
    return "-";
  }
  return "+";
}

function gapAfter(
  child: ResolvedDriverNode,
  next: ResolvedDriverNode | undefined,
  m: LayoutMetrics,
): number {
  const hasBranch = child.children.length > 0 || (next?.children.length ?? 0) > 0;
  return hasBranch ? m.branchGap : m.siblingGap;
}

function measureSpans(
  node: ResolvedDriverNode,
  metrics: LayoutMetrics,
  spans: Map<string, number>,
): number {
  if (node.children.length === 0) {
    spans.set(node.id, metrics.cardHeight);
    return metrics.cardHeight;
  }
  let total = 0;
  node.children.forEach((child, index) => {
    total += measureSpans(child, metrics, spans);
    if (index < node.children.length - 1) {
      total += gapAfter(child, node.children[index + 1], metrics);
    }
  });
  const span = Math.max(metrics.cardHeight, total);
  spans.set(node.id, span);
  return span;
}

interface LayoutCursor {
  readonly metrics: LayoutMetrics;
  readonly spans: ReadonlyMap<string, number>;
  readonly trunkOffset: number;
  readonly nodes: PositionedNode[];
  readonly edges: PositionedEdge[];
  readonly junctions: PositionedJunction[];
}

interface ParentGeometry {
  readonly parent: ResolvedDriverNode;
  readonly x: number;
  readonly parentCenterY: number;
  readonly childCenters: readonly {
    readonly child: ResolvedDriverNode;
    readonly centerY: number;
  }[];
}

function addChildGeometry(geom: ParentGeometry, cursor: LayoutCursor): void {
  const { parent, x, parentCenterY, childCenters } = geom;
  const { metrics, trunkOffset, edges, junctions } = cursor;
  const fromX = x + metrics.cardWidth;
  const trunkX = fromX + trunkOffset;
  const toX = fromX + metrics.columnGap;
  junctions.push({
    id: `junc__${parent.id}`,
    parent,
    x: trunkX,
    y: parentCenterY,
    stemPath: `M ${String(fromX)} ${String(parentCenterY)} L ${String(trunkX)} ${String(parentCenterY)}`,
    operator: junctionOperator(parent),
  });
  for (const item of childCenters) {
    const toY = item.centerY;
    const ctrlX = trunkX + (toX - trunkX) * 0.5;
    const path = `M ${String(trunkX)} ${String(parentCenterY)} C ${String(ctrlX)} ${String(parentCenterY)}, ${String(ctrlX)} ${String(toY)}, ${String(toX)} ${String(toY)}`;
    edges.push({
      id: `edge__${parent.id}__${item.child.id}`,
      parent,
      child: item.child,
      fromX,
      fromY: parentCenterY,
      trunkX,
      toX,
      toY,
      path,
      labelX: cubicPoint([trunkX, ctrlX, ctrlX, toX], 0.52),
      labelY: cubicPoint([parentCenterY, parentCenterY, toY, toY], 0.52),
    });
  }
}

function placeNode(
  node: ResolvedDriverNode,
  parent: ResolvedDriverNode | undefined,
  depth: number,
  top: number,
  cursor: LayoutCursor,
): number {
  const { metrics, spans, nodes } = cursor;
  const x = metrics.padding + depth * (metrics.cardWidth + metrics.columnGap);
  const span = spans.get(node.id) ?? metrics.cardHeight;
  if (node.children.length === 0) {
    const y = top + (span - metrics.cardHeight) / 2;
    nodes.push({
      node,
      ...(parent === undefined ? {} : { parent }),
      depth,
      x,
      y,
      width: metrics.cardWidth,
      height: metrics.cardHeight,
    });
    return y + metrics.cardHeight / 2;
  }
  let totalChildrenSpan = 0;
  node.children.forEach((child, index) => {
    totalChildrenSpan += spans.get(child.id) ?? metrics.cardHeight;
    if (index < node.children.length - 1) {
      totalChildrenSpan += gapAfter(child, node.children[index + 1], metrics);
    }
  });
  let cursorY = top + Math.max(0, (span - totalChildrenSpan) / 2);
  const childCenters: { readonly child: ResolvedDriverNode; readonly centerY: number }[] = [];
  node.children.forEach((child, index) => {
    const childSpan = spans.get(child.id) ?? metrics.cardHeight;
    childCenters.push({ child, centerY: placeNode(child, node, depth + 1, cursorY, cursor) });
    cursorY += childSpan;
    if (index < node.children.length - 1) {
      cursorY += gapAfter(child, node.children[index + 1], metrics);
    }
  });
  const firstCenter = childCenters[0]?.centerY ?? top + metrics.cardHeight / 2;
  const lastCenter = childCenters.at(-1)?.centerY ?? firstCenter;
  const centerY = (firstCenter + lastCenter) / 2;
  nodes.push({
    node,
    ...(parent === undefined ? {} : { parent }),
    depth,
    x,
    y: centerY - metrics.cardHeight / 2,
    width: metrics.cardWidth,
    height: metrics.cardHeight,
  });
  addChildGeometry({ parent: node, x, parentCenterY: centerY, childCenters }, cursor);
  return centerY;
}

export function layoutDriverTree(
  root: ResolvedDriverNode,
  metrics: LayoutMetrics = LAYOUT_METRICS,
): TreeLayout {
  const spans = new Map<string, number>();
  measureSpans(root, metrics, spans);
  const cursor: LayoutCursor = {
    metrics,
    spans,
    trunkOffset: Math.min(28, Math.round(metrics.columnGap * 0.27)),
    nodes: [],
    edges: [],
    junctions: [],
  };
  placeNode(root, undefined, 0, metrics.padding, cursor);
  let maxX = metrics.padding * 2 + metrics.cardWidth;
  let maxY = metrics.padding * 2 + metrics.cardHeight;
  for (const item of cursor.nodes) {
    maxX = Math.max(maxX, item.x + item.width + metrics.padding + 28);
    maxY = Math.max(maxY, item.y + item.height + metrics.padding);
  }
  return {
    nodes: cursor.nodes,
    edges: cursor.edges,
    junctions: cursor.junctions,
    bounds: { width: maxX, height: maxY },
  };
}
