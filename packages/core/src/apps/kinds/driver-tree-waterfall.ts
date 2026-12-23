// The steps of a driver tree's waterfall (concept/apps.md#driver-trees): what each visible leaf
// added to or took from the root's change, largest increase first and largest decrease last,
// ending on the net change. Plain arithmetic over the resolved tree, so it follows every filter.
import { columnLabel } from "@dipper/contracts";
import { reconcilingLeafImpacts, type ResolvedDriverNode } from "./driver-tree-math.ts";

/** What a node is called: its own label, its column's, or its id. */
export const driverNodeTitle = (node: ResolvedDriverNode): string =>
  node.node.label ?? (node.column ? columnLabel(node.column) : node.id);

export interface WaterfallStep {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  /** Where the bar starts and ends, as a running total from zero. */
  readonly start: number;
  readonly end: number;
  readonly kind: "driver" | "rest" | "unattributed" | "total";
  /** The node a driver's bar stands for. */
  readonly nodeId?: string | undefined;
}

type Item = Omit<WaterfallStep, "start" | "end">;

/** The most bars drawn before the smallest drivers share one. */
const MOST_BARS = 8;
/** The share of the change the drivers may leave unexplained before a bar says so. */
const GAP_TOLERANCE = 0.005;

function collectTitles(node: ResolvedDriverNode, out: Map<string, string>): void {
  out.set(node.id, driverNodeTitle(node));
  for (const child of node.children) {
    collectTitles(child, out);
  }
}

function driverItems(root: ResolvedDriverNode): Item[] {
  const titles = new Map<string, string>();
  collectTitles(root, titles);
  // Each level's Other is what its relation leaves over; the Not attributed bar adds them up.
  const real = reconcilingLeafImpacts(root).filter((leaf) => !leaf.isSynthetic);
  return real.map((leaf) => ({
    id: leaf.id,
    label: titles.get(leaf.id) ?? leaf.id,
    value: leaf.rootDelta,
    kind: "driver",
    nodeId: leaf.id,
  }));
}

function gapItem(rootDelta: number, drivers: readonly Item[]): Item | undefined {
  const explained = drivers.reduce((sum, item) => sum + item.value, 0);
  const scale = Math.max(
    Math.abs(rootDelta),
    drivers.reduce((sum, item) => sum + Math.abs(item.value), 0),
  );
  const gap = rootDelta - explained;
  if (Math.abs(gap) <= GAP_TOLERANCE * scale) {
    return undefined;
  }
  return { id: "__unattributed", label: "Not attributed", value: gap, kind: "unattributed" };
}

function withRest(items: readonly Item[], most: number): Item[] {
  if (items.length <= most + 1) {
    return [...items];
  }
  const bySize = items.toSorted((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const rest = bySize.slice(most);
  return [
    ...bySize.slice(0, most),
    {
      id: "__rest",
      label: `${String(rest.length)} smaller drivers`,
      value: rest.reduce((sum, item) => sum + item.value, 0),
      kind: "rest",
    },
  ];
}

/** The waterfall's bars, or nothing when there is no comparison or too little to compare. */
export function waterfallSteps(
  root: ResolvedDriverNode,
  most: number = MOST_BARS,
): WaterfallStep[] | undefined {
  const drivers = driverItems(root);
  if (root.delta === null || drivers.length < 2) {
    return undefined;
  }
  const gap = gapItem(root.delta, drivers);
  const items = [...withRest(drivers, most), ...(gap === undefined ? [] : [gap])];
  // Largest increase first, largest decrease last: one descending order does both.
  const ordered = items.toSorted((a, b) => b.value - a.value);
  let running = 0;
  const steps = ordered.map((item): WaterfallStep => {
    const start = running;
    running += item.value;
    return { ...item, start, end: running };
  });
  return [
    ...steps,
    {
      id: "__total",
      label: "Net change",
      value: root.delta,
      start: 0,
      end: root.delta,
      kind: "total",
    },
  ];
}
