// Variance math, reconciliation, and primary-driver scoring for driver trees
// (concept/apps.md#driver-trees). Pure and browser-safe so the UI and app.check share exact math.
import type { Column } from "../../cube/schema.ts";
import type { NumberFormat } from "../format.ts";
import type { DatasetResult } from "../result.ts";
import {
  driverNodeId,
  type DriverDirection,
  type DriverNode,
  type DriverRelation,
} from "./driver-tree.ts";
import {
  childSign,
  reconcileAdditive,
  type DriverDatasetState,
  type EdgeAttribution,
  type ParentSummary,
  type ReconciliationInfo,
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

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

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

function readMetrics(
  node: DriverNode,
  states: ReadonlyMap<string, DriverDatasetState>,
): MetricValues {
  const state = states.get(node.dataset);
  if (state === undefined || state.status === "loading") {
    return { status: "loading", ...EMPTY_VALUES };
  }
  if (state.status === "error") {
    return { status: "error", errorMessage: state.message, errorCode: state.code, ...EMPTY_VALUES };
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

function logMean(a: number, b: number): number {
  if (Math.abs(a - b) <= 1e-9) {
    return (a + b) / 2;
  }
  return (a - b) / Math.log(a / b);
}

interface QuotientOperands {
  readonly parentCur: number;
  readonly parentPrior: number;
  readonly numCur: number;
  readonly numPrior: number;
  readonly denCur: number;
  readonly denPrior: number;
}

function toQuotientOperands(
  parent: ParentSummary,
  num: ResolvedDriverNode,
  den: ResolvedDriverNode,
): QuotientOperands | undefined {
  if (
    parent.current === null ||
    parent.prior === null ||
    num.current === null ||
    num.prior === null ||
    den.current === null ||
    den.prior === null
  ) {
    return undefined;
  }
  return {
    parentCur: parent.current,
    parentPrior: parent.prior,
    numCur: num.current,
    numPrior: num.prior,
    denCur: den.current,
    denPrior: den.prior,
  };
}

function allPositive(op: QuotientOperands): boolean {
  return (
    op.parentCur > 0 &&
    op.parentPrior > 0 &&
    op.numCur > 0 &&
    op.numPrior > 0 &&
    op.denCur > 0 &&
    op.denPrior > 0
  );
}

function quotientImpacts(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  const [num, den] = children;
  if (num === undefined || den === undefined) {
    return [];
  }
  const op = toQuotientOperands(parent, num, den);
  if (op === undefined) {
    return [null, null];
  }
  if (allPositive(op)) {
    const mean = logMean(op.parentCur, op.parentPrior);
    return [mean * Math.log(op.numCur / op.numPrior), -mean * Math.log(op.denCur / op.denPrior)];
  }
  const midDen = (op.denPrior + op.denCur) / 2;
  if (Math.abs(midDen) <= 1e-9) {
    return [null, null];
  }
  const midParent = (op.parentPrior + op.parentCur) / 2;
  return [(num.delta ?? 0) / midDen, (-midParent * (den.delta ?? 0)) / midDen];
}

function productImpacts(children: readonly ResolvedDriverNode[]): readonly (number | null)[] {
  const [a, b] = children;
  if (a === undefined || b === undefined) {
    return [];
  }
  if (a.current === null || a.prior === null || b.current === null || b.prior === null) {
    return [null, null];
  }
  const midB = (b.prior + b.current) / 2;
  const midA = (a.prior + a.current) / 2;
  return [(a.delta ?? 0) * midB, midA * (b.delta ?? 0)];
}

function computeImpacts(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  if (parent.relation === "product") {
    return productImpacts(children);
  }
  if (parent.relation === "quotient") {
    return quotientImpacts(parent, children);
  }
  if (parent.relation === "directional") {
    return children.map((child) => child.delta);
  }
  return children.map((child) => {
    const sign = childSign(child.node, parent.relation);
    return child.delta === null ? null : sign * child.delta;
  });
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
  parent: ParentSummary,
  child: ResolvedDriverNode,
  mode: EdgeAttribution["mode"],
  impact: number | null,
): EdgeAttribution["sentiment"] {
  if (child.isSynthetic === true || mode === "share") {
    return "neutral";
  }
  if (parent.relation === "directional") {
    return sentimentOf(child.delta, child.direction);
  }
  return sentimentOf(impact, parent.direction);
}

interface BuildAttributionInput {
  readonly parent: ParentSummary;
  readonly child: ResolvedDriverNode;
  readonly impact: number | null;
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
  const { parent, child, impact, totalAbsImpact, index } = input;
  const shareOfParent = computeShareOfParent(parent, child);
  const hasCompare = parent.prior !== null && child.prior !== null && impact !== null;
  const mode = edgeMode(parent.relation, hasCompare);
  const pp = hasCompare && Math.abs(parent.prior) > 1e-9 ? impact / Math.abs(parent.prior) : null;
  const impactShare =
    hasCompare && totalAbsImpact > 1e-9 ? Math.abs(impact) / totalAbsImpact : null;
  return {
    delta: hasCompare ? impact : null,
    shareOfParent,
    impactShare,
    pp,
    childPctChange: child.pctChange,
    sentiment: edgeSentiment(parent, child, mode, impact),
    operator: operatorFor(parent.relation, child.node, index),
    mode,
  };
}

function applyEdgeAttributions(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): ResolvedDriverNode[] {
  const impacts = computeImpacts(parent, children);
  const totalAbsImpact = impacts.reduce<number>(
    (total, impact) => (impact === null ? total : total + Math.abs(impact)),
    0,
  );
  return children.map((child, index) => ({
    ...child,
    attribution: buildEdgeAttribution({
      parent,
      child,
      impact: impacts[index] ?? null,
      totalAbsImpact,
      index,
    }),
  }));
}

function childPrimaryScore(child: ResolvedDriverNode): number {
  if (child.isSynthetic === true || child.status !== "ready") {
    return -1;
  }
  const delta = child.attribution?.delta;
  return delta !== null && delta !== undefined ? Math.abs(delta) : Math.abs(child.current ?? 0);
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

interface ResolveContext {
  readonly states: ReadonlyMap<string, DriverDatasetState>;
  readonly expandedIds: ReadonlySet<string>;
  readonly treeFormat: NumberFormat | undefined;
}

interface ResolveChildrenInput {
  readonly id: string;
  readonly node: DriverNode;
  readonly path: readonly number[];
  readonly depth: number;
  readonly parent: ParentSummary;
  readonly parentColumn?: Column | undefined;
  readonly parentFormat?: NumberFormat | undefined;
  readonly ctx: ResolveContext;
}

function resolveExpandedChildren(input: ResolveChildrenInput): {
  readonly children: readonly ResolvedDriverNode[];
  readonly reconciliation: ReconciliationInfo;
} {
  const { id, node, path, depth, parent, parentColumn, parentFormat, ctx } = input;
  const mapped = (node.children ?? []).map((child, index) =>
    resolveNode(child, [...path, index], depth + 1, ctx),
  );
  if (parent.relation === "sum" || parent.relation === "signed_sum") {
    const reconciled = reconcileAdditive({
      nodeId: id,
      depth,
      parent,
      children: mapped,
      treeFormat: ctx.treeFormat,
      parentColumn,
      parentFormat,
    });
    return {
      children: applyEdgeAttributions(parent, reconciled.children),
      reconciliation: reconciled.info,
    };
  }
  const hasIncomplete = mapped.some((child) => child.status !== "ready" || child.current === null);
  const status: ReconciliationInfo["status"] =
    parent.relation === "directional"
      ? "directional"
      : hasIncomplete
        ? "incomplete"
        : parent.prior === null
          ? "no_compare"
          : "reconciled";
  return {
    children: applyEdgeAttributions(parent, mapped),
    reconciliation: { status, residualCurrent: null, residualDelta: null },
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
  const metrics = readMetrics(node, ctx.states);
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
  const parent: ParentSummary = {
    relation: node.relation ?? "sum",
    current: metrics.current,
    prior: metrics.prior,
    delta: metrics.delta,
    direction,
  };
  return {
    ...base,
    ...resolveExpandedChildren({
      id,
      node,
      path,
      depth,
      parent,
      parentColumn: metrics.column,
      parentFormat: base.format,
      ctx,
    }),
  };
}

export function resolveDriverTree(
  root: DriverNode,
  states: ReadonlyMap<string, DriverDatasetState>,
  expandedIds: ReadonlySet<string>,
  treeFormat?: NumberFormat,
): ResolvedDriverNode {
  const resolved = resolveNode(root, [], 0, { states, expandedIds, treeFormat });
  return markPrimaryPath(resolved, resolved.children.length > 0);
}
