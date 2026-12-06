// Variance math, reconciliation, and primary-driver scoring for driver trees
// (concept/apps.md#driver-trees). Pure and browser-safe so the UI and app.check share exact math.
import type { Column } from "../../cube/schema.ts";
import {
  type NumberFormat,
  driverNodeId,
  styleOf,
  type DriverDirection,
  type DriverNode,
  type DriverRelation,
  type DatasetResult,
} from "@dipper/contracts";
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

interface ComputedImpact {
  readonly impact: number | null;
  readonly estimated: boolean;
}

interface PositivePair {
  readonly cur: number;
  readonly prior: number;
}

type MetricStyle = "number" | "currency" | "percent";

const APPROX_MIN_RATIO = 0.5;
const APPROX_MAX_RATIO = 2.0;

function metricStyle(column?: Column, format?: NumberFormat): MetricStyle {
  return format?.style ?? styleOf(column?.format);
}

function approxMatches(actual: number, expected: number): boolean {
  if (actual <= 0 || expected <= 0) {
    return false;
  }
  const ratio = actual / expected;
  return ratio >= APPROX_MIN_RATIO && ratio <= APPROX_MAX_RATIO;
}

function positivePair(cur: number | null, prior: number | null): PositivePair | undefined {
  if (cur === null || prior === null || cur <= 0 || prior <= 0) {
    return undefined;
  }
  return { cur, prior };
}

function allSameFieldAsParent(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): boolean {
  return children.every((child) => child.node.field === parent.field);
}

function allPositiveChildren(
  children: readonly ResolvedDriverNode[],
): readonly PositivePair[] | undefined {
  const pairs: PositivePair[] = [];
  for (const child of children) {
    const pair = child.status === "ready" ? positivePair(child.current, child.prior) : undefined;
    if (pair === undefined) {
      return undefined;
    }
    pairs.push(pair);
  }
  return pairs;
}

function twoPositiveChildren(children: readonly ResolvedDriverNode[]):
  | {
      readonly num: ResolvedDriverNode;
      readonly den: ResolvedDriverNode;
      readonly numPair: PositivePair;
      readonly denPair: PositivePair;
    }
  | undefined {
  if (children.length !== 2) {
    return undefined;
  }
  const [num, den] = children;
  const cPairs = allPositiveChildren(children);
  if (num === undefined || den === undefined || cPairs === undefined) {
    return undefined;
  }
  const [numPair, denPair] = cPairs;
  if (numPair === undefined || denPair === undefined) {
    return undefined;
  }
  return { num, den, numPair, denPair };
}

function productStylesCompatible(
  parentStyle: MetricStyle,
  childStyles: readonly MetricStyle[],
): boolean {
  const currencyCount = childStyles.filter((style) => style === "currency").length;
  return parentStyle === "currency" ? currencyCount === 1 : currencyCount === 0;
}

function quotientStylesCompatible(
  parentStyle: MetricStyle,
  numStyle: MetricStyle,
  denStyle: MetricStyle,
): boolean {
  if (parentStyle === "currency") {
    return numStyle === "currency" && denStyle !== "currency";
  }
  if (parentStyle === "percent") {
    return numStyle === denStyle;
  }
  return numStyle === denStyle || (numStyle === "number" && denStyle === "percent");
}

function approxProductPairs(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): { readonly parent: PositivePair; readonly children: readonly PositivePair[] } | undefined {
  const pPair = positivePair(parent.current, parent.prior);
  if (pPair === undefined || children.length < 2 || allSameFieldAsParent(parent, children)) {
    return undefined;
  }
  const cPairs = allPositiveChildren(children);
  if (cPairs === undefined) {
    return undefined;
  }
  const okStyles = productStylesCompatible(
    metricStyle(parent.column, parent.format),
    children.map((child) => metricStyle(child.column, child.format)),
  );
  if (!okStyles) {
    return undefined;
  }
  const prodCur = cPairs.reduce((acc, item) => acc * item.cur, 1);
  const prodPrior = cPairs.reduce((acc, item) => acc * item.prior, 1);
  return approxMatches(prodCur, pPair.cur) && approxMatches(prodPrior, pPair.prior)
    ? { parent: pPair, children: cPairs }
    : undefined;
}

function approxQuotientPairs(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
):
  | { readonly parent: PositivePair; readonly num: PositivePair; readonly den: PositivePair }
  | undefined {
  const pPair = positivePair(parent.current, parent.prior);
  const two = twoPositiveChildren(children);
  if (pPair === undefined || two === undefined || allSameFieldAsParent(parent, children)) {
    return undefined;
  }
  const okStyles = quotientStylesCompatible(
    metricStyle(parent.column, parent.format),
    metricStyle(two.num.column, two.num.format),
    metricStyle(two.den.column, two.den.format),
  );
  if (!okStyles) {
    return undefined;
  }
  const matches =
    approxMatches(two.numPair.cur / two.denPair.cur, pPair.cur) &&
    approxMatches(two.numPair.prior / two.denPair.prior, pPair.prior);
  return matches ? { parent: pPair, num: two.numPair, den: two.denPair } : undefined;
}

function directionSign(parentDir: DriverDirection, childDir: DriverDirection): 1 | -1 {
  if (parentDir === "neutral" || childDir === "neutral" || parentDir === childDir) {
    return 1;
  }
  return -1;
}

function lmdiImpact(parent: PositivePair, child: PositivePair, sign: 1 | -1): number {
  return sign * logMean(parent.cur, parent.prior) * Math.log(child.cur / child.prior);
}

function proportionalImpact(parent: ParentSummary, child: ResolvedDriverNode): number | null {
  const sign = directionSign(parent.direction, child.direction);
  const pPair = positivePair(parent.current, parent.prior);
  const cPair = positivePair(child.current, child.prior);
  if (pPair !== undefined && cPair !== undefined) {
    return lmdiImpact(pPair, cPair, sign);
  }
  if (child.pctChange !== null && parent.prior !== null && Math.abs(parent.prior) > 1e-9) {
    return sign * Math.abs(parent.prior) * child.pctChange;
  }
  return null;
}

function singleDirectionalImpact(parent: ParentSummary, child: ResolvedDriverNode): ComputedImpact {
  if (child.status !== "ready" || child.delta === null) {
    return { impact: null, estimated: false };
  }
  const sameStyle =
    metricStyle(child.column, child.format) === metricStyle(parent.column, parent.format);
  if (sameStyle) {
    return {
      impact: directionSign(parent.direction, child.direction) * child.delta,
      estimated: false,
    };
  }
  return { impact: proportionalImpact(parent, child), estimated: true };
}

function directionalImpacts(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly ComputedImpact[] {
  if (parent.current === null || parent.prior === null) {
    return children.map(() => ({ impact: null, estimated: false }));
  }
  const prod = approxProductPairs(parent, children);
  if (prod !== undefined) {
    return prod.children.map((pair) => ({
      impact: lmdiImpact(prod.parent, pair, 1),
      estimated: true,
    }));
  }
  const quot = approxQuotientPairs(parent, children);
  if (quot !== undefined) {
    return [
      { impact: lmdiImpact(quot.parent, quot.num, 1), estimated: true },
      { impact: lmdiImpact(quot.parent, quot.den, -1), estimated: true },
    ];
  }
  return children.map((child) => singleDirectionalImpact(parent, child));
}

function computeImpacts(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly ComputedImpact[] {
  if (parent.relation === "product") {
    return productImpacts(children).map((impact) => ({ impact, estimated: false }));
  }
  if (parent.relation === "quotient") {
    return quotientImpacts(parent, children).map((impact) => ({ impact, estimated: false }));
  }
  if (parent.relation === "directional") {
    return directionalImpacts(parent, children);
  }
  return children.map((child) => {
    const sign = childSign(child.node, parent.relation);
    return { impact: child.delta === null ? null : sign * child.delta, estimated: false };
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
  return sentimentOf(impact, parent.direction);
}

interface BuildAttributionInput {
  readonly parent: ParentSummary;
  readonly child: ResolvedDriverNode;
  readonly impact: number | null;
  readonly estimated: boolean;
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
  const { parent, child, impact, estimated, totalAbsImpact, index } = input;
  const shareOfParent = computeShareOfParent(parent, child);
  const hasCompare = parent.prior !== null && child.prior !== null && impact !== null;
  const mode = edgeMode(parent.relation, hasCompare);
  const pp = hasCompare && Math.abs(parent.prior) > 1e-9 ? impact / Math.abs(parent.prior) : null;
  const impactShare =
    hasCompare && totalAbsImpact > 1e-9 ? Math.abs(impact) / totalAbsImpact : null;
  return {
    delta: hasCompare ? impact : null,
    ...(hasCompare && estimated ? { isEstimated: true } : {}),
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
    (total, item) => (item.impact === null ? total : total + Math.abs(item.impact)),
    0,
  );
  return children.map((child, index) => {
    const entry = impacts[index] ?? { impact: null, estimated: false };
    return {
      ...child,
      attribution: buildEdgeAttribution({
        parent,
        child,
        impact: entry.impact,
        estimated: entry.estimated,
        totalAbsImpact,
        index,
      }),
    };
  });
}

function productMultipliers(children: readonly ResolvedDriverNode[]): readonly (number | null)[] {
  const [a, b] = children;
  if (a === undefined || b === undefined) {
    return [];
  }
  if (a.current === null || a.prior === null || b.current === null || b.prior === null) {
    return [null, null];
  }
  return [(b.prior + b.current) / 2, (a.prior + a.current) / 2];
}

function quotientMultipliers(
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
    return [mean / logMean(op.numCur, op.numPrior), -mean / logMean(op.denCur, op.denPrior)];
  }
  const midDen = (op.denPrior + op.denCur) / 2;
  if (Math.abs(midDen) <= 1e-9) {
    return [null, null];
  }
  const midParent = (op.parentPrior + op.parentCur) / 2;
  return [1 / midDen, -midParent / midDen];
}

function singleDirectionalMultiplier(
  parent: ParentSummary,
  child: ResolvedDriverNode,
): number | null {
  if (child.status !== "ready") {
    return null;
  }
  const sign = directionSign(parent.direction, child.direction);
  if (metricStyle(child.column, child.format) === metricStyle(parent.column, parent.format)) {
    return sign;
  }
  const pPair = positivePair(parent.current, parent.prior);
  const cPair = positivePair(child.current, child.prior);
  if (pPair !== undefined && cPair !== undefined) {
    return (sign * logMean(pPair.cur, pPair.prior)) / logMean(cPair.cur, cPair.prior);
  }
  if (
    parent.prior !== null &&
    child.prior !== null &&
    Math.abs(parent.prior) > 1e-9 &&
    Math.abs(child.prior) > 1e-9
  ) {
    return sign * (Math.abs(parent.prior) / Math.abs(child.prior));
  }
  return null;
}

function directionalMultipliers(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  if (parent.current === null || parent.prior === null) {
    return children.map(() => null);
  }
  const prod = approxProductPairs(parent, children);
  if (prod !== undefined) {
    const mean = logMean(prod.parent.cur, prod.parent.prior);
    return prod.children.map((pair) => mean / logMean(pair.cur, pair.prior));
  }
  const quot = approxQuotientPairs(parent, children);
  if (quot !== undefined) {
    const mean = logMean(quot.parent.cur, quot.parent.prior);
    return [
      mean / logMean(quot.num.cur, quot.num.prior),
      -mean / logMean(quot.den.cur, quot.den.prior),
    ];
  }
  return children.map((child) => singleDirectionalMultiplier(parent, child));
}

function computeMultipliers(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  if (parent.relation === "product") {
    return productMultipliers(children);
  }
  if (parent.relation === "quotient") {
    return quotientMultipliers(parent, children);
  }
  if (parent.relation === "directional") {
    return directionalMultipliers(parent, children);
  }
  return children.map((child) => childSign(child.node, parent.relation));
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

function expandNode(
  base: ResolvedDriverNode,
  path: readonly number[],
  ctx: ResolveContext,
): ResolvedDriverNode {
  const parent: ParentSummary = {
    ...base,
    field: base.node.field,
    relation: base.node.relation ?? "sum",
  };
  const mapped = (base.node.children ?? []).map((child, index) =>
    resolveNode(child, [...path, index], base.depth + 1, ctx),
  );
  if (parent.relation === "sum" || parent.relation === "signed_sum") {
    const reconciled = reconcileAdditive({
      nodeId: base.id,
      depth: base.depth,
      parent,
      children: mapped,
      treeFormat: ctx.treeFormat,
      parentColumn: base.column,
      parentFormat: base.format,
    });
    return {
      ...base,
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
    ...base,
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
  return expandNode(base, path, ctx);
}

interface RootImpactContext {
  readonly rootDirection: DriverDirection;
  readonly rootScale: number;
}

function rootSentimentFor(
  child: ResolvedDriverNode,
  attr: EdgeAttribution,
  rootDelta: number | null,
  rootDirection: DriverDirection,
): "good" | "bad" | "neutral" {
  if (child.isSynthetic === true || attr.mode === "share") {
    return "neutral";
  }
  return sentimentOf(rootDelta, rootDirection);
}

function rootAttributionFor(
  child: ResolvedDriverNode,
  multiplier: number | null,
  inDirectional: boolean,
  ctx: RootImpactContext,
): EdgeAttribution | undefined {
  const attr = child.attribution;
  if (attr === undefined) {
    return undefined;
  }
  const rootDelta = multiplier !== null && attr.delta !== null ? multiplier * attr.delta : null;
  const rootImpactShare =
    rootDelta !== null && ctx.rootScale > 1e-9 ? Math.abs(rootDelta) / ctx.rootScale : null;
  const isRootEstimated = inDirectional || attr.isEstimated === true;
  return {
    ...attr,
    rootDelta,
    rootImpactShare,
    rootSentiment: rootSentimentFor(child, attr, rootDelta, ctx.rootDirection),
    ...(rootDelta !== null && isRootEstimated ? { isRootEstimated: true } : {}),
  };
}

function propagateRootImpacts(
  node: ResolvedDriverNode,
  multiplier: number | null,
  inDirectional: boolean,
  ctx: RootImpactContext,
): ResolvedDriverNode {
  if (node.children.length === 0) {
    return node;
  }
  const relation = node.node.relation ?? "sum";
  const parent: ParentSummary = { ...node, field: node.node.field, relation };
  const localMults = computeMultipliers(parent, node.children);
  const childDirectional = inDirectional || relation === "directional";
  return {
    ...node,
    children: node.children.map((child, index) => {
      const localMult = localMults[index] ?? null;
      const nextMult = multiplier !== null && localMult !== null ? multiplier * localMult : null;
      const updated = {
        ...child,
        attribution: rootAttributionFor(child, multiplier, childDirectional, ctx),
      };
      return propagateRootImpacts(updated, nextMult, childDirectional, ctx);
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

export interface GroupedDriverImpact {
  readonly field: string;
  readonly rootDelta: number;
  readonly nodeIds: readonly string[];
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

function collectReconcilingLeaves(node: ResolvedDriverNode, out: DriverLeafImpact[]): void {
  if (node.attribution?.isRootEstimated === true) {
    return;
  }
  if (node.children.length === 0 || node.node.relation === "directional") {
    const leaf = toLeafImpact(node);
    if (leaf !== undefined) {
      out.push(leaf);
    }
    return;
  }
  for (const child of node.children) {
    collectReconcilingLeaves(child, out);
  }
}

export function reconcilingLeafImpacts(root: ResolvedDriverNode): DriverLeafImpact[] {
  const out: DriverLeafImpact[] = [];
  collectReconcilingLeaves(root, out);
  return out;
}

export function rankDriverImpactsByField(root: ResolvedDriverNode): GroupedDriverImpact[] {
  const grouped = new Map<string, { rootDelta: number; nodeIds: string[] }>();
  for (const leaf of reconcilingLeafImpacts(root)) {
    if (leaf.isSynthetic || leaf.field === "") {
      continue;
    }
    const entry = grouped.get(leaf.field);
    if (entry === undefined) {
      grouped.set(leaf.field, { rootDelta: leaf.rootDelta, nodeIds: [leaf.id] });
    } else {
      entry.rootDelta += leaf.rootDelta;
      entry.nodeIds.push(leaf.id);
    }
  }
  return [...grouped.entries()]
    .map(([field, { rootDelta, nodeIds }]) => ({ field, rootDelta, nodeIds }))
    .toSorted((a, b) => Math.abs(b.rootDelta) - Math.abs(a.rootDelta));
}

export function resolveDriverTree(
  root: DriverNode,
  states: ReadonlyMap<string, DriverDatasetState>,
  expandedIds: ReadonlySet<string>,
  treeFormat?: NumberFormat,
): ResolvedDriverNode {
  const resolved = resolveNode(root, [], 0, { states, expandedIds, treeFormat });
  const withRootImpacts = propagateRootImpacts(resolved, 1, false, {
    rootDirection: resolved.direction,
    rootScale: rootImpactScale(resolved),
  });
  return markPrimaryPath(withRootImpacts, withRootImpacts.children.length > 0);
}
