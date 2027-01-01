// What a driver tree shows (concept/apps.md#driver-trees): each node's values, whether the children
// combine to their parent, what each contributed to the change, and the path of the largest
// drivers. Pure and browser-safe, so the page and app.check share exact math.
import { finiteNumber } from "../numbers.ts";
import type { Column } from "../../cube/schema.ts";
import {
  type App,
  type NumberFormat,
  datasetGrouping,
  driverNodeId,
  type DriverDirection,
  type DriverNode,
  type DatasetResult,
} from "@dipper/contracts";
import { combined, impactsOf, signsOf, type Impact } from "./driver-tree-relations.ts";

export type DriverDatasetState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string; readonly code?: string | undefined }
  | { readonly status: "ready"; readonly result: DatasetResult };

type Sentiment = "good" | "bad" | "neutral";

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

/** A node with its values, before what it contributed is known. */
interface MeasuredNode extends MetricValues {
  readonly id: string;
  readonly node: DriverNode;
  readonly depth: number;
  /** An Other that holds what its siblings leave of their parent. */
  readonly isSynthetic?: boolean | undefined;
  readonly format?: NumberFormat | undefined;
  readonly direction: DriverDirection;
  readonly sentiment: Sentiment;
  /**
   * Whether the children combine to the node in both periods: exactly, with an Other for a small
   * gap, or not at all. Incomplete when a value is missing. Unset without arithmetic to check.
   */
  readonly reconciliation?: "reconciled" | "adjusted" | "unreconciled" | "incomplete" | undefined;
  readonly children: readonly MeasuredNode[];
}

/** What a node added to or took from the change above it. */
interface EdgeAttribution {
  /**
   * Whether it shows its part of the change, its share of the parent without one, or nothing but
   * its own change, as a related driver with no arithmetic to the parent.
   */
  readonly mode: "variance" | "share" | "directional";
  /** Its part of its parent's change, in the parent's units. */
  readonly delta: number | null;
  /** That part's size over all its siblings' together. */
  readonly impactShare: number | null;
  readonly sentiment: Sentiment;
  readonly shareOfParent: number | null;
  /** Its part of the root's change, in the root's units, where the arithmetic carries that far. */
  readonly rootDelta: number | null;
  readonly rootImpactShare: number | null;
  readonly rootSentiment: Sentiment;
}

export interface ResolvedDriverNode extends MeasuredNode {
  readonly attribution?: EdgeAttribution | undefined;
  readonly isPrimaryDriver: boolean;
  readonly children: readonly ResolvedDriverNode[];
}

const EMPTY_VALUES = { current: null, prior: null, delta: null, pctChange: null };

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

/** Both periods' values with the change between them. */
function changeOf(current: number | null, prior: number | null) {
  const delta = current !== null && prior !== null ? current - prior : null;
  const pctChange =
    delta !== null && prior !== null && Math.abs(prior) > 1e-9 ? delta / Math.abs(prior) : null;
  return { current, prior, delta, pctChange };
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
  const hasAnyRow = curRows.length > 0 || (cmp?.rows ?? []).length > 0;
  const current = readRowValue(curRows, node.field, hasAnyRow);
  const prior = cmp === null ? null : readRowValue(cmp.rows, node.field, hasAnyRow);
  return { status: "ready", ...changeOf(current, prior), column };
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

interface ResolveContext {
  readonly datasets: App["datasets"];
  readonly states: ReadonlyMap<string, DriverDatasetState>;
  readonly expandedIds: ReadonlySet<string>;
  readonly treeFormat: NumberFormat | undefined;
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

function sentimentOf(delta: number | null, direction: DriverDirection): Sentiment {
  if (delta === null || direction === "neutral" || Math.abs(delta) <= 1e-12) {
    return "neutral";
  }
  return delta > 0 === (direction === "up_is_good") ? "good" : "bad";
}

const ZERO_EPS = 1e-6;
const MAX_AUTO_OTHER_SHARE = 0.05;

/** What the relation leaves of the parent in one period, or null when it has no answer. */
function gapIn(
  parent: MeasuredNode,
  children: readonly MeasuredNode[],
  period: "current" | "prior",
): number | null {
  const actual = parent[period];
  const modeled = combined(parent.node, children, period);
  return actual === null || modeled === null ? null : actual - modeled;
}

function otherNode(parent: MeasuredNode, current: number, prior: number | null): MeasuredNode {
  const id = `${parent.id}__other`;
  return {
    id,
    node: {
      id,
      label: "Other (unattributed)",
      subtitle: "Unmodeled residual",
      dataset: "",
      field: "",
      direction: "neutral",
    },
    depth: parent.depth + 1,
    isSynthetic: true,
    status: "ready",
    ...changeOf(current, prior),
    column: parent.column,
    format: parent.format,
    direction: "neutral",
    sentiment: "neutral",
    children: [],
  };
}

/** The largest of the values, whichever way they go. */
const sizeOf = (values: readonly (number | null)[]): number =>
  Math.max(...values.map((value) => Math.abs(value ?? 0)));

/** Checks the children against what the relation says the parent is, adding Other for a small gap. */
function reconcile(
  parent: MeasuredNode,
  children: readonly MeasuredNode[],
): Pick<MeasuredNode, "children" | "reconciliation"> {
  if (parent.node.relation === "directional") {
    return { children };
  }
  const current = gapIn(parent, children, "current");
  const prior = gapIn(parent, children, "prior");
  if (current === null || (prior === null && parent.prior !== null)) {
    return { children, reconciliation: "incomplete" };
  }
  const gaps = prior === null ? [current] : [current, prior];
  // A floor of one would hide gaps larger than the rates being explained.
  const scale = sizeOf([parent.current, parent.prior]);
  if (
    sizeOf([...gaps, current - (prior ?? current)]) <= Math.max(Number.EPSILON, ZERO_EPS * scale)
  ) {
    return { children, reconciliation: "reconciled" };
  }
  return sizeOf(gaps) <= MAX_AUTO_OTHER_SHARE * scale
    ? { children: [...children, otherNode(parent, current, prior)], reconciliation: "adjusted" }
    : { children, reconciliation: "unreconciled" };
}

function measure(
  node: DriverNode,
  path: readonly number[],
  depth: number,
  ctx: ResolveContext,
): MeasuredNode {
  const id = driverNodeId(node, path);
  const direction = node.direction ?? "up_is_good";
  const metrics = readMetrics(node, ctx);
  const base: MeasuredNode = {
    id,
    node,
    depth,
    ...metrics,
    format:
      node.format && ctx.treeFormat
        ? { ...ctx.treeFormat, ...node.format }
        : (node.format ?? ctx.treeFormat),
    direction,
    sentiment: sentimentOf(metrics.delta, direction),
    children: [],
  };
  const { children = [] } = node;
  if (children.length === 0 || !ctx.expandedIds.has(id)) {
    return base;
  }
  const measured = children.map((child, index) => measure(child, [...path, index], depth + 1, ctx));
  return { ...base, ...reconcile(base, measured) };
}

/** What each child did to the parent's change. Empty where the children don't explain it. */
function explainedImpacts(parent: MeasuredNode): readonly Impact[] {
  const { node, delta, reconciliation, children } = parent;
  if (delta === null || (reconciliation !== "reconciled" && reconciliation !== "adjusted")) {
    return [];
  }
  const real = children.filter(({ isSynthetic }) => isSynthetic !== true);
  const others = children
    .slice(real.length)
    .map((other) => ({ delta: other.delta, multiplier: 1 }));
  return [...impactsOf(node, real), ...others];
}

const totalSize = (impacts: readonly Impact[]): number =>
  impacts.reduce((total, impact) => total + Math.abs(impact.delta ?? 0), 0);

/** The root's change, which every part of it is measured against. */
interface Whole {
  readonly direction: DriverDirection;
  readonly size: number;
}

function shareOfParent(
  parent: MeasuredNode,
  child: MeasuredNode,
  sign: number | undefined,
): number | null {
  const { relation = "sum" } = parent.node;
  const additive = relation === "sum" || relation === "signed_sum";
  if (!additive || parent.current === null || child.current === null) {
    return null;
  }
  return Math.abs(parent.current) <= 1e-9 ? null : ((sign ?? 1) * child.current) / parent.current;
}

const shareOf = (delta: number | null, size: number): number | null =>
  delta === null || size <= 1e-9 ? null : Math.abs(delta) / size;

/** How much a child stands out among its siblings. */
function prominence(
  parent: MeasuredNode,
  child: MeasuredNode,
  delta: number | null | undefined,
): number {
  if (child.isSynthetic === true || child.status !== "ready") {
    return -1;
  }
  // Related drivers come in different units, so the largest relative move leads.
  const own = parent.node.relation === "directional" ? child.pctChange : child.current;
  return Math.abs(delta ?? own ?? 0);
}

function modeOf(parent: MeasuredNode, delta: number | null): EdgeAttribution["mode"] {
  if (parent.node.relation === "directional") {
    return "directional";
  }
  return delta === null ? "share" : "variance";
}

const times = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? null : a * b;

const NO_IMPACT: Impact = { delta: null, multiplier: null };

/** Works out each child's part in its parent's change, and carries it up to the root's. */
function attribute(
  node: MeasuredNode,
  whole: Whole,
  /** What a unit of this node's change is worth to the root, or null where that is unknown. */
  worth: number | null,
  isPrimaryDriver: boolean,
  attribution?: EdgeAttribution,
): ResolvedDriverNode {
  const impacts = explainedImpacts(node);
  const size = totalSize(impacts);
  const signs = signsOf(node.node);
  const scores = node.children.map((child, at) => prominence(node, child, impacts[at]?.delta));
  const leading = scores.indexOf(Math.max(0, ...scores));
  const children = node.children.map((child, at) => {
    const { delta, multiplier } = impacts[at] ?? NO_IMPACT;
    const rootDelta = times(worth, delta);
    const feeling = (amount: number | null, direction: DriverDirection) =>
      child.isSynthetic === true ? "neutral" : sentimentOf(amount, direction);
    const part: EdgeAttribution = {
      mode: modeOf(node, delta),
      delta,
      impactShare: shareOf(delta, size),
      sentiment: feeling(delta, node.direction),
      shareOfParent:
        node.prior !== null && delta === null ? null : shareOfParent(node, child, signs[at]),
      rootDelta,
      rootImpactShare: shareOf(rootDelta, whole.size),
      rootSentiment: feeling(rootDelta, whole.direction),
    };
    return attribute(
      child,
      whole,
      times(worth, multiplier),
      isPrimaryDriver && at === leading,
      part,
    );
  });
  return { ...node, attribution, isPrimaryDriver, children };
}

export function resolveDriverTree(
  root: DriverNode,
  states: ReadonlyMap<string, DriverDatasetState>,
  expandedIds: ReadonlySet<string>,
  treeFormat?: NumberFormat,
  datasets?: App["datasets"],
): ResolvedDriverNode {
  const measured = measure(root, [], 0, { states, expandedIds, treeFormat, datasets });
  const size = Math.max(Math.abs(measured.delta ?? 0), totalSize(explainedImpacts(measured)));
  const whole = { direction: measured.direction, size };
  return attribute(measured, whole, 1, measured.children.length > 0);
}

export interface DriverLeafImpact {
  readonly id: string;
  readonly rootDelta: number;
  readonly isSynthetic: boolean;
}

/** The open leaves' parts in the root's change. A related driver's own drivers don't add up to it. */
export function reconcilingLeafImpacts(node: ResolvedDriverNode): DriverLeafImpact[] {
  if (node.children.length > 0 && node.node.relation !== "directional") {
    return node.children.flatMap(reconcilingLeafImpacts);
  }
  const { id, attribution, isSynthetic = false } = node;
  const rootDelta = attribution?.rootDelta ?? null;
  return rootDelta === null ? [] : [{ id, rootDelta, isSynthetic }];
}
