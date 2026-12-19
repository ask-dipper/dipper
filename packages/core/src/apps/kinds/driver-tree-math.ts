// Variance math, reconciliation, and primary-driver scoring for driver trees
// (concept/apps.md#driver-trees). Pure and browser-safe so the UI and app.check share exact math.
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
import {
  evaluateFormula,
  parseFormula,
  shapleyImpacts,
  type FormulaAst,
} from "./driver-tree-formula.ts";
import {
  childSign,
  reconcileChildren,
  type DriverDatasetState,
  type EdgeAttribution,
  type ParentModel,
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

export function finiteNumber(value: unknown): number | null {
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

interface FormulaInputs {
  readonly formula: { readonly ast: FormulaAst };
  readonly names: readonly string[];
}

function readFormula(parent: ParentSummary): { readonly ast: FormulaAst } | undefined {
  if (parent.formula === undefined) {
    return undefined;
  }
  const parsed = parseFormula(parent.formula);
  return "problem" in parsed ? undefined : parsed;
}

function formulaInputs(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): FormulaInputs | undefined {
  const formula = readFormula(parent);
  return formula === undefined ? undefined : { formula, names: children.map((child) => child.id) };
}

function periodValues(
  children: readonly ResolvedDriverNode[],
  pick: (child: ResolvedDriverNode) => number | null,
): ReadonlyMap<string, number> | undefined {
  const values = new Map<string, number>();
  for (const child of children) {
    const value = pick(child);
    if (value === null) {
      return undefined;
    }
    values.set(child.id, value);
  }
  return values;
}

function formulaImpacts(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  const inputs = formulaInputs(parent, children);
  const prior = periodValues(children, (child) => child.prior);
  const current = periodValues(children, (child) => child.current);
  if (inputs === undefined || prior === undefined || current === undefined) {
    return children.map(() => null);
  }
  return shapleyImpacts(inputs.formula.ast, inputs.names, { prior, current });
}

/** Each real child's contribution to the parent's change, in the parent's units. */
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
  if (parent.relation === "formula") {
    return formulaImpacts(parent, children);
  }
  if (parent.relation === "directional") {
    // Related drivers have no arithmetic to the parent, so no amount is theirs to claim.
    return children.map(() => null);
  }
  return children.map((child) => {
    const sign = childSign(child.node, parent.relation);
    return child.delta === null ? null : sign * child.delta;
  });
}

function quotientModel(values: readonly number[]): number | null {
  const [num, den] = values;
  if (num === undefined || den === undefined || Math.abs(den) <= 1e-12) {
    return null;
  }
  return num / den;
}

function formulaModel(parent: ParentSummary, children: readonly ResolvedDriverNode[]): ParentModel {
  const inputs = formulaInputs(parent, children);
  if (inputs === undefined) {
    return () => null;
  }
  return (values) =>
    evaluateFormula(
      inputs.formula.ast,
      new Map(inputs.names.map((name, index) => [name, values[index] ?? Number.NaN])),
    );
}

/** What the parent's relation says it is, from its children's values in one period. */
function parentModel(parent: ParentSummary, children: readonly ResolvedDriverNode[]): ParentModel {
  if (parent.relation === "product") {
    return (values) => values.reduce((acc, value) => acc * value, 1);
  }
  if (parent.relation === "quotient") {
    return quotientModel;
  }
  if (parent.relation === "formula") {
    return formulaModel(parent, children);
  }
  const signs = children.map((child) => childSign(child.node, parent.relation));
  return (values) => values.reduce((sum, value, index) => sum + (signs[index] ?? 1) * value, 0);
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
  // A synthetic Other holds what the relation leaves over, so its own change is its contribution.
  const real = children.filter((child) => child.isSynthetic !== true);
  const realImpacts = computeImpacts(parent, real);
  const impacts = children.map((child) =>
    child.isSynthetic === true ? child.delta : (realImpacts[real.indexOf(child)] ?? null),
  );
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

function formulaMultipliers(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  return formulaImpacts(parent, children).map((impact, index) => {
    const delta = children[index]?.delta ?? null;
    return impact === null || delta === null || Math.abs(delta) <= 1e-12 ? null : impact / delta;
  });
}

/** What one unit of each child's own change is worth in the parent's units. */
function computeMultipliers(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
): readonly (number | null)[] {
  const real = children.filter((child) => child.isSynthetic !== true);
  if (parent.relation === "product") {
    return productMultipliers(real);
  }
  if (parent.relation === "quotient") {
    return quotientMultipliers(parent, real);
  }
  if (parent.relation === "formula") {
    return formulaMultipliers(parent, real);
  }
  if (parent.relation === "directional") {
    return children.map(() => null);
  }
  return children.map((child) => childSign(child.node, parent.relation));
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
  const parent: ParentSummary = {
    ...base,
    field: base.node.field,
    formula: base.node.formula,
    relation: base.node.relation ?? "sum",
  };
  const mapped = (base.node.children ?? []).map((child, index) =>
    resolveNode(child, [...path, index], base.depth + 1, ctx),
  );
  if (parent.relation === "directional") {
    return {
      ...base,
      children: applyEdgeAttributions(parent, mapped),
      reconciliation: { status: "directional", residualCurrent: null, residualDelta: null },
    };
  }
  const reconciled = reconcileChildren({
    nodeId: base.id,
    depth: base.depth,
    parent,
    children: mapped,
    model: parentModel(parent, mapped),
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
    rootSentiment: rootSentimentFor(child, attr, rootDelta, ctx.rootDirection),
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
  const parent: ParentSummary = {
    ...node,
    field: node.node.field,
    formula: node.node.formula,
    relation: node.node.relation ?? "sum",
  };
  const localMults = computeMultipliers(parent, node.children);
  return {
    ...node,
    children: node.children.map((child, index) => {
      const localMult = localMults[index] ?? null;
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

function collectReconcilingLeaves(node: ResolvedDriverNode, out: DriverLeafImpact[]): void {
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
