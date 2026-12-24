// All stages share one count scale. Spare space at an unbalanced node is intentional:
// filling it would visually invent or lose observations.
import { linkHorizontal } from "d3-shape";
interface Link {
  stage: number;
  source: string;
  target: string;
  value: number;
}
export interface SankeyNode {
  stage: number;
  label: string;
  inbound: number;
  outbound: number;
  x: number;
  y: number;
  height: number;
  inOffset: number;
  outOffset: number;
}
function nodesOf(stages: readonly string[], links: readonly Link[]) {
  const columns = stages.map(() => new Map<string, SankeyNode>());
  function get(stage: number, label: string) {
    const column = columns[stage];
    if (!column) {
      throw new Error("Unknown stage");
    }
    const existing = column.get(label);
    if (existing) {
      return existing;
    }
    const node = {
      stage,
      label,
      inbound: 0,
      outbound: 0,
      x: 0,
      y: 0,
      height: 0,
      inOffset: 0,
      outOffset: 0,
    };
    column.set(label, node);
    return node;
  }
  const pairs = links.map((link) => {
    const a = get(link.stage, link.source),
      b = get(link.stage + 1, link.target);
    a.outbound += link.value;
    b.inbound += link.value;
    return { a, b, value: link.value };
  });
  return {
    columns: columns.map((c) => [...c.values()].sort((a, b) => a.label.localeCompare(b.label))),
    pairs,
  };
}
const magnitude = (node: SankeyNode) => Math.max(node.inbound, node.outbound);
const GAP = 18,
  TOP = 30;
function scale(column: SankeyNode[], height: number) {
  return (
    (height - TOP - GAP * Math.max(0, column.length - 1)) /
    column.reduce((sum, n) => sum + magnitude(n), 0)
  );
}
export function sankeyLayout(
  stages: readonly string[],
  links: readonly Link[],
  width: number,
  height: number,
): {
  nodes: SankeyNode[];
  bands: { a: SankeyNode; b: SankeyNode; value: number; thickness: number; path: string }[];
  k: number;
  step: number;
} | null {
  const { columns, pairs } = nodesOf(stages, links);
  const step = width / stages.length;
  const nodes = columns.flat();
  if (
    step < 120 ||
    columns.some((c) => c.length > 12) ||
    stages.some((s) => s.length * 10 + 8 > step) ||
    nodes.some((n) => n.label.length * 10 + 10 > step / 2)
  ) {
    return null;
  }
  const k = Math.min(...columns.filter((c) => c.length).map((c) => scale(c, height)));
  if (!Number.isFinite(k) || links.some((link) => link.value * k < 1)) {
    return null;
  }
  for (const [stage, column] of columns.entries()) {
    let y = TOP;
    for (const node of column) {
      node.x = (stage + 0.5) * step;
      node.y = y;
      node.height = magnitude(node) * k;
      y += node.height + GAP;
    }
  }
  const path = linkHorizontal();
  const bands = pairs.map(({ a, b, value }) => {
    const thickness = value * k;
    const source: [number, number] = [a.x + 6, a.y + a.outOffset + thickness / 2],
      target: [number, number] = [b.x, b.y + b.inOffset + thickness / 2];
    a.outOffset += thickness;
    b.inOffset += thickness;
    return { a, b, value, thickness, path: path({ source, target }) ?? "" };
  });
  return { nodes, bands, k, step };
}
