// Variance math, reconciliation, and primary-driver scoring for driver trees
// (concept/apps.md#driver-trees). Pure and browser-safe so the UI and app.check share exact math.
import { finiteNumber } from "../numbers.ts";
import type { Column } from "../../cube/schema.ts";
import {
  type App,
  type NumberFormat,
  datasetGrouping,
  driverNodeId,
  type DriverDirection,
  type DriverNode,
  type DriverRelation,
  type DatasetResult,
} from "@dipper/contracts";
import { relationMath, type DriverImpact } from "./driver-tree-impact.ts";
import {
  childSign,
  reconcileChildren,
  type DriverDatasetState,
  type EdgeAttribution,
  type ParentSummary,
  type ResolvedDriverNode,
} from "./driver-tree-reconcile.ts";

export type { DriverDatasetState, ResolvedDriverNode } from "./driver-tree-reconcile.ts";

interface MetricValues {
  readonly status: "ready" | "loading" | "error";
  readonly errorMessage?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly current: number | null;
  readonly prior: number | null;
  readonly delta: number | null;
  readonly pctChange: number | null;
  readonly column?: Column | undefined;
}

const EMPTY_VALUES = {
  current: null,
  prior: null,
  delta: null,
  pctChange: null,
};

function readRowValue(
  rows: readonly Readonly<Record<string, unknown>>[],
  field: string,
  emptyAsZero: boolean,
): number | null {
  if (rows.length === 0) {
    return emptyAsZero ? 0 : null;
  }
  return finiteNumber(rows[0]?.[field]);
}

function extractMetricValues(node: DriverNode, result: DatasetResult): MetricValues {
  const column = result.columns.find((col) => col.name === node.field);
  if (column === undefined) {
    return {
      status: "error",
      errorMessage: `Field ${node.field} missing from dataset ${node.dataset}.`,
      ...EMPTY_VALUES,
    };
  }
  const curRows = result.current.rows;
  const cmp = result.comparison;
  const cmpRows = cmp === null ? [] : cmp.rows;
  const hasAnyRow = curRows.length > 0 || cmpRows.length > 0;
  const current = readRowValue(curRows, node.field, hasAnyRow);
  const prior = cmp === null ? null : readRowValue(cmpRows, node.field, hasAnyRow);
  const delta = current !== null && prior !== null ? current - prior : null;
  const pctChange =
    delta !== null && prior !== null && Math.abs(prior) > 1e-9 ? delta / Math.abs(prior) : null;
  return { status: "ready", current, prior, delta, pctChange, column };
}

// A limit can hide all but one group. Derived datasets can also return multiple
// rows without declaring a grouping, so check the results of both periods.
function scalarPeriods(name: string, datasets: App["datasets"], result: DatasetResult): boolean {
  const dataset =
    datasets !== undefined && Object.hasOwn(datasets, name) ? datasets[name] : undefined;
  if (dataset !== undefined && datasetGrouping(dataset).length > 0) {
    return false;
  }
  return [result.current, result.comparison].every(
    (period) => period === null || (!period.truncated && period.rows.length <= 1),
  );
}

function readMetrics(node: DriverNode, { states, datasets }: ResolveContext): MetricValues {
  const state = states.get(node.dataset);
  if (state === undefined || state.status === "loading") {
    return { status: "loading", ...EMPTY_VALUES };
  }
  if (state.status === "error") {
    return { status: "error", errorMessage: state.message, errorCode: state.code, ...EMPTY_VALUES };
  }
  if (!scalarPeriods(node.dataset, datasets, state.result)) {
    return {
      status: "error",
      errorMessage: `Remove grouping. Use one total per period for ${node.dataset}.`,
      ...EMPTY_VALUES,
    };
  }
  return extractMetricValues(node, state.result);
}

function sentimentOf(delta: number | null, direction: DriverDirection): "good" | "bad" | "neutral" {
  if (delta === null || direction === "neutral" || Math.abs(delta) <= 1e-12) {
    return "neutral";
  }
  if (direction === "up_is_good") {
    return delta > 0 ? "good" : "bad";
  }
  return delta < 0 ? "good" : "bad";
}

function mergedFormat(
  nodeFormat: NumberFormat | undefined,
  treeFormat: NumberFormat | undefined,
): NumberFormat | undefined {
  if (treeFormat === undefined) {
    return nodeFormat;
  }
  return nodeFormat === undefined ? treeFormat : { ...treeFormat, ...nodeFormat };
}

function operatorFor(
  relation: DriverRelation,
  child: DriverNode,
  index: number,
): EdgeAttribution["operator"] {
  if (relation === "product") {
    return "×";
  }
  if (relation === "quotient") {
    return index === 0 ? "+" : "÷";
  }
  if (relation === "formula") {
    return "ƒ";
  }
  if (relation === "directional") {
    return "~";
  }
  return childSign(child, relation) === -1 ? "-" : "+";
}

function edgeMode(relation: DriverRelation, hasCompare: boolean): EdgeAttribution["mode"] {
  if (relation === "directional") {
    return "directional";
  }
  if (!hasCompare) {
    return "share";
  }
  return relation === "quotient" ? "pp" : "variance";
}

function edgeSentiment(
  child: ResolvedDriverNode,
  mode: EdgeAttribution["mode"],
  delta: number | null,
  direction: DriverDirection,
): EdgeAttribution["sentiment"] {
  if (child.isSynthetic === true || mode === "share") {
    return "neutral";
  }
  return sentimentOf(delta, direction);
}

const NO_IMPACT: DriverImpact = { delta: null, multiplier: null };

interface BuildAttributionInput {
  readonly parent: ParentSummary;
  readonly child: ResolvedDriverNode;
  readonly impact: DriverImpact;
  readonly totalAbsImpact: number;
  readonly index: number;
}

function computeShareOfParent(parent: ParentSummary, child: ResolvedDriverNode): number | null {
  const isAdditive = parent.relation === "sum" || parent.relation === "signed_sum";
  if (!isAdditive || parent.current === null || child.current === null) {
    return null;
  }
  if (Math.abs(parent.current) <= 1e-9) {
    return null;
  }
  return (childSign(child.node, parent.relation) * child.current) / parent.current;
}

function buildEdgeAttribution(input: BuildAttributionInput): EdgeAttribution {
  const { parent, child, totalAbsImpact, index } = input;
  const { delta, multiplier } = input.impact;
  const shareOfParent =
    parent.prior !== null && delta === null ? null : computeShareOfParent(parent, child);
  const hasCompare = parent.prior !== null && delta !== null;
  const mode = edgeMode(parent.relation, hasCompare);
  const pp = hasCompare && Math.abs(parent.prior) > 1e-9 ? delta / Math.abs(parent.prior) : null;
  const impactShare = hasCompare && totalAbsImpact > 1e-9 ? Math.abs(delta) / totalAbsImpact : null;
  return {
    delta,
    multiplier,
    shareOfParent,
    impactShare,
    pp,
    childPctChange: child.pctChange,
    sentiment: edgeSentiment(child, mode, delta, parent.direction),
    operator: operatorFor(parent.relation, child.node, index),
    mode,
  };
}

function applyEdgeAttributions(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
  realImpacts: readonly DriverImpact[] = [],
): ResolvedDriverNode[] {
  const impacts = children.map((child, index) =>
    child.isSynthetic === true ? { delta: child.delta, multiplier: 1 } : realImpacts[index],
  );
  const totalAbsImpact = impacts.reduce((total, impact) => total + Math.abs(impact?.delta ?? 0), 0);
  return children.map((child, index) => ({
    ...child,
    attribution: buildEdgeAttribution({
      parent,
      child,
      impact: impacts[index] ?? NO_IMPACT,
      totalAbsImpact,
      index,
    }),
  }));
}

function unattributedScore(child: ResolvedDriverNode): number {
  // Related drivers come in different units, so the largest relative move leads.
  return child.attribution?.mode === "directional"
    ? Math.abs(child.pctChange ?? 0)
    : Math.abs(child.current ?? 0);
}

function childPrimaryScore(child: ResolvedDriverNode): number {
  if (child.isSynthetic === true || child.status !== "ready") {
    return -1;
  }
  const delta = child.attribution?.delta ?? null;
  return delta === null ? unattributedScore(child) : Math.abs(delta);
}

function markPrimaryPath(node: ResolvedDriverNode, onPath: boolean): ResolvedDriverNode {
  if (node.children.length === 0) {
    return { ...node, isPrimaryDriver: onPath };
  }
  let bestId: string | undefined;
  let bestScore = -1;
  for (const child of node.children) {
    const score = childPrimaryScore(child);
    if (score > bestScore) {
      bestScore = score;
      bestId = child.id;
    }
  }
  return {
    ...node,
    isPrimaryDriver: onPath,
    children: node.children.map((child) => markPrimaryPath(child, onPath && child.id === bestId)),
  };
}

function parentSummary(resolved: ResolvedDriverNode): ParentSummary {
  const { formula, relation = "sum" } = resolved.node;
  return { ...resolved, formula, relation };
}

interface ResolveContext {
  readonly datasets: App["datasets"];
  readonly states: ReadonlyMap<string, DriverDatasetState>;
  readonly expandedIds: ReadonlySet<string>;
  readonly treeFormat: NumberFormat | undefined;
}

function expandNode(
  base: ResolvedDriverNode,
  path: readonly number[],
  ctx: ResolveContext,
): ResolvedDriverNode {
  const parent = parentSummary(base);
  const mapped = (base.node.children ?? []).map((child, index) =>
    resolveNode(child, [...path, index], base.depth + 1, ctx),
  );
  if (parent.relation === "directional") {
    return {
      ...base,
      children: applyEdgeAttributions(parent, mapped),
      reconciliation: { status: "directional" },
    };
  }
  const relation = relationMath(parent, mapped);
  const reconciled = reconcileChildren({
    nodeId: base.id,
    depth: base.depth,
    parent,
    children: mapped,
    model: relation.model,
  });
  const { status } = reconciled.info;
  const impacts =
    parent.delta !== null && (status === "reconciled" || status === "adjusted")
      ? relation.impacts()
      : [];
  return {
    ...base,
    children: applyEdgeAttributions(parent, reconciled.children, impacts),
    reconciliation: reconciled.info,
  };
}

function resolveNode(
  node: DriverNode,
  path: readonly number[],
  depth: number,
  ctx: ResolveContext,
): ResolvedDriverNode {
  const id = driverNodeId(node, path);
  const direction = node.direction ?? "up_is_good";
  const metrics = readMetrics(node, ctx);
  const hasChildren = (node.children?.length ?? 0) > 0;
  const base: ResolvedDriverNode = {
    id,
    node,
    depth,
    status: metrics.status,
    errorMessage: metrics.errorMessage,
    errorCode: metrics.errorCode,
    current: metrics.current,
    prior: metrics.prior,
    delta: metrics.delta,
    pctChange: metrics.pctChange,
    column: metrics.column,
    format: mergedFormat(node.format, ctx.treeFormat),
    direction,
    sentiment: sentimentOf(metrics.delta, direction),
    isPrimaryDriver: false,
    children: [],
  };
  if (!hasChildren || !ctx.expandedIds.has(id)) {
    return base;
  }
  return expandNode(base, path, ctx);
}

interface RootImpactContext {
  readonly rootDirection: DriverDirection;
  readonly rootScale: number;
}

function rootAttributionFor(
  child: ResolvedDriverNode,
  multiplier: number | null,
  ctx: RootImpactContext,
): EdgeAttribution | undefined {
  const attr = child.attribution;
  if (attr === undefined) {
    return undefined;
  }
  const rootDelta = multiplier !== null && attr.delta !== null ? multiplier * attr.delta : null;
  const rootImpactShare =
    rootDelta !== null && ctx.rootScale > 1e-9 ? Math.abs(rootDelta) / ctx.rootScale : null;
  return {
    ...attr,
    rootDelta,
    rootImpactShare,
    rootSentiment: edgeSentiment(child, attr.mode, rootDelta, ctx.rootDirection),
  };
}

function propagateRootImpacts(
  node: ResolvedDriverNode,
  multiplier: number | null,
  ctx: RootImpactContext,
): ResolvedDriverNode {
  if (node.children.length === 0) {
    return node;
  }
  return {
    ...node,
    children: node.children.map((child) => {
      const localMult = child.attribution?.multiplier ?? null;
      const nextMult = multiplier !== null && localMult !== null ? multiplier * localMult : null;
      const updated = { ...child, attribution: rootAttributionFor(child, multiplier, ctx) };
      return propagateRootImpacts(updated, nextMult, ctx);
    }),
  };
}

function rootImpactScale(root: ResolvedDriverNode): number {
  const childAbsSum = root.children.reduce<number>((total, child) => {
    const delta = child.attribution?.delta;
    return delta === null || delta === undefined ? total : total + Math.abs(delta);
  }, 0);
  return Math.max(Math.abs(root.delta ?? 0), childAbsSum);
}

export interface DriverLeafImpact {
  readonly id: string;
  readonly field: string;
  readonly rootDelta: number;
  readonly isSynthetic: boolean;
}

function toLeafImpact(node: ResolvedDriverNode): DriverLeafImpact | undefined {
  const rootDelta = node.attribution?.rootDelta;
  if (node.depth === 0 || rootDelta === null || rootDelta === undefined) {
    return undefined;
  }
  return {
    id: node.id,
    field: node.node.field,
    rootDelta,
    isSynthetic: node.isSynthetic === true,
  };
}

export function reconcilingLeafImpacts(node: ResolvedDriverNode): DriverLeafImpact[] {
  if (node.children.length === 0 || node.node.relation === "directional") {
    const leaf = toLeafImpact(node);
    return leaf === undefined ? [] : [leaf];
  }
  return node.children.flatMap((child) => reconcilingLeafImpacts(child));
}

export function resolveDriverTree(
  root: DriverNode,
  states: ReadonlyMap<string, DriverDatasetState>,
  expandedIds: ReadonlySet<string>,
  treeFormat?: NumberFormat,
  datasets?: App["datasets"],
): ResolvedDriverNode {
  const resolved = resolveNode(root, [], 0, { states, expandedIds, treeFormat, datasets });
  const withRootImpacts = propagateRootImpacts(resolved, 1, {
    rootDirection: resolved.direction,
    rootScale: rootImpactScale(resolved),
  });
  return markPrimaryPath(withRootImpacts, withRootImpacts.children.length > 0);
}
