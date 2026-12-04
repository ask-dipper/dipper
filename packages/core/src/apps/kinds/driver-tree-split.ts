// Pure, browser-safe transform expanding live ad-hoc dimension splits inside a driver tree.
import type { Column } from "../../cube/schema.ts";
import { formatCell, type FormatCell } from "../format.ts";
import type { DatasetResult, DatasetSlice } from "../result.ts";
import { driverNodeId, type DriverNode } from "./driver-tree.ts";
import type { DriverDatasetState } from "./driver-tree-reconcile.ts";

export interface DriverNodeSplitSpec {
  readonly dimension: string;
  readonly dimensionTitle: string;
}

export type DriverNodeSplitState =
  | { readonly status: "loading"; readonly spec: DriverNodeSplitSpec }
  | {
      readonly status: "error";
      readonly spec: DriverNodeSplitSpec;
      readonly message: string;
      readonly code?: string | undefined;
    }
  | {
      readonly status: "ready";
      readonly spec: DriverNodeSplitSpec;
      readonly result: DatasetResult;
    };

export interface DriverNodeOrigin {
  readonly dataset: string;
  readonly slice: readonly DatasetSlice[];
  readonly isAdHoc: boolean;
  readonly isRolledUpOther: boolean;
}

const MAX_SPLIT_CHILDREN = 6;

interface SliceEntry {
  readonly rawValue: string | null;
  readonly label: string;
  readonly current: number | null;
  readonly prior: number | null;
  readonly sortScore: number;
}

interface RawPair {
  readonly rawValue: string | null;
  readonly label: string;
  readonly value: number | null;
}

interface SplitEnv {
  readonly baseStates: ReadonlyMap<string, DriverDatasetState>;
  readonly splits: ReadonlyMap<string, DriverNodeSplitState>;
  readonly states: Map<string, DriverDatasetState>;
  readonly origins: Map<string, DriverNodeOrigin>;
}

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

function dimensionDisplay(
  raw: FormatCell | undefined,
  dimCol: Column | undefined,
): { readonly key: string | null; readonly label: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { key: null, label: "(blank)" };
  }
  const key = String(raw);
  return { key, label: dimCol === undefined ? key : formatCell(raw, dimCol) };
}

function addRowValue(
  out: Map<string | null, RawPair>,
  raw: FormatCell | undefined,
  val: number | null,
  dimCol: Column | undefined,
): void {
  const { key, label } = dimensionDisplay(raw, dimCol);
  const prev = out.get(key);
  const value = prev === undefined ? val : val === null ? prev.value : (prev.value ?? 0) + val;
  out.set(key, { rawValue: key, label, value });
}

function rowValuesByKey(
  rows: readonly Readonly<Record<string, FormatCell | undefined>>[],
  dimension: string,
  field: string,
  dimCol: Column | undefined,
): Map<string | null, RawPair> {
  const out = new Map<string | null, RawPair>();
  for (const row of rows) {
    addRowValue(out, row[dimension], finiteNumber(row[field]), dimCol);
  }
  return out;
}

function periodValue(pair: RawPair | undefined, fallback: number | null): number | null {
  return pair === undefined ? fallback : pair.value;
}

function sortScoreFor(current: number | null, prior: number | null, comparing: boolean): number {
  if (comparing && current !== null && prior !== null) {
    return Math.abs(current - prior);
  }
  return Math.abs(current ?? 0);
}

function sliceEntryFor(
  key: string | null,
  pairs: { readonly cur: RawPair | undefined; readonly cmp: RawPair | undefined },
  opts: { readonly comparing: boolean; readonly additive: boolean },
): SliceEntry {
  const label = pairs.cur?.label ?? pairs.cmp?.label ?? "(blank)";
  const fallback = opts.additive ? 0 : null;
  const current = periodValue(pairs.cur, fallback);
  const prior = opts.comparing ? periodValue(pairs.cmp, fallback) : null;
  const sortScore = sortScoreFor(current, prior, opts.comparing);
  return { rawValue: key, label, current, prior, sortScore };
}

function pairSlices(
  result: DatasetResult,
  dimension: string,
  field: string,
  additive: boolean,
): SliceEntry[] {
  const dimCol = result.columns.find((col) => col.name === dimension);
  const curMap = rowValuesByKey(result.current.rows, dimension, field, dimCol);
  const cmp = result.comparison;
  const cmpMap = cmp === null ? undefined : rowValuesByKey(cmp.rows, dimension, field, dimCol);
  const keys = new Set<string | null>([...curMap.keys(), ...(cmpMap?.keys() ?? [])]);
  const opts = { comparing: cmpMap !== undefined, additive };
  const entries = [...keys].map((key) =>
    sliceEntryFor(key, { cur: curMap.get(key), cmp: cmpMap?.get(key) }, opts),
  );
  return entries.toSorted(
    (a, b) => b.sortScore - a.sortScore || Math.abs(b.current ?? 0) - Math.abs(a.current ?? 0),
  );
}

function buildSliceDataset(
  template: DatasetResult,
  columns: DatasetResult["columns"],
  field: string,
  values: { readonly current: number | null; readonly prior: number | null },
): DatasetResult {
  const { current, prior } = values;
  return {
    columns,
    current: {
      dates: template.current.dates,
      rows: current === null ? [] : [{ [field]: current }],
      truncated: false,
    },
    comparison:
      template.comparison === null
        ? null
        : {
            compare: template.comparison.compare,
            dates: template.comparison.dates,
            rows: prior === null ? [] : [{ [field]: prior }],
            truncated: false,
          },
    note: template.note,
  };
}

function placeholderSplitResult(
  parent: DriverNode,
  parentId: string,
  opts: { readonly suffix: string; readonly label: string; readonly state: DriverDatasetState },
  env: SplitEnv,
): DriverNode {
  const childId = `${parentId}__split__${opts.suffix}`;
  const dsKey = `__split__:${childId}`;
  env.states.set(dsKey, opts.state);
  return {
    ...parent,
    relation: "sum",
    collapsed: false,
    children: [{ id: childId, label: opts.label, dataset: dsKey, field: parent.field }],
  };
}

interface ChildBuildContext {
  readonly parent: DriverNode;
  readonly parentId: string;
  readonly parentOrigin: DriverNodeOrigin;
  readonly spec: DriverNodeSplitSpec;
  readonly result: DatasetResult;
  readonly metricCol: Column;
  readonly columns: DatasetResult["columns"];
}

function buildSliceChild(
  ctx: ChildBuildContext,
  entry: SliceEntry,
  index: number,
  env: SplitEnv,
): DriverNode {
  const { parent, parentId, parentOrigin, spec, result, columns } = ctx;
  const childId = `${parentId}__split__${String(index)}`;
  const dsKey = `__split__:${childId}`;
  env.states.set(dsKey, {
    status: "ready",
    result: buildSliceDataset(result, columns, parent.field, {
      current: entry.current,
      prior: entry.prior,
    }),
  });
  const childOrigin: DriverNodeOrigin = {
    dataset: parentOrigin.dataset,
    slice: [...parentOrigin.slice, { member: spec.dimension, value: entry.rawValue }],
    isAdHoc: true,
    isRolledUpOther: false,
  };
  const draft: DriverNode = {
    id: childId,
    label: entry.label,
    subtitle: `${spec.dimensionTitle} = ${entry.label}`,
    dataset: dsKey,
    field: parent.field,
    ...(parent.sparkline === undefined ? {} : { sparkline: parent.sparkline }),
    ...(parent.direction === undefined ? {} : { direction: parent.direction }),
    ...(parent.format === undefined ? {} : { format: parent.format }),
  };
  return applyNode(draft, [index], childOrigin, env);
}

function buildOtherNode(
  ctx: ChildBuildContext,
  tail: readonly SliceEntry[],
  env: SplitEnv,
): DriverNode {
  const { parent, parentId, parentOrigin, result, columns } = ctx;
  const otherId = `${parentId}__split__other`;
  const dsKey = `__split__:${otherId}`;
  const current = tail.reduce((acc, item) => acc + (item.current ?? 0), 0);
  const prior =
    result.comparison === null ? null : tail.reduce((acc, item) => acc + (item.prior ?? 0), 0);
  env.states.set(dsKey, {
    status: "ready",
    result: buildSliceDataset(result, columns, parent.field, { current, prior }),
  });
  env.origins.set(otherId, { ...parentOrigin, isAdHoc: true, isRolledUpOther: true });
  return {
    id: otherId,
    label: `Other (${String(tail.length)} more)`,
    subtitle: "Remaining slices",
    dataset: dsKey,
    field: parent.field,
    direction: "neutral",
    ...(parent.format === undefined ? {} : { format: parent.format }),
  };
}

function readySplitNode(
  parent: DriverNode,
  parentId: string,
  splitCtx: {
    readonly origin: DriverNodeOrigin;
    readonly split: Extract<DriverNodeSplitState, { readonly status: "ready" }>;
  },
  env: SplitEnv,
): DriverNode {
  const { spec, result } = splitCtx.split;
  const metricCol = result.columns.find((col) => col.name === parent.field);
  if (metricCol === undefined) {
    return placeholderSplitResult(
      parent,
      parentId,
      {
        suffix: "error",
        label: spec.dimensionTitle,
        state: { status: "error", message: `Field ${parent.field} missing from split result.` },
      },
      env,
    );
  }
  const additive = metricCol.aggType === "sum" || metricCol.aggType === "count";
  const slices = pairSlices(result, spec.dimension, parent.field, additive);
  if (slices.length === 0) {
    return placeholderSplitResult(
      parent,
      parentId,
      {
        suffix: "error",
        label: spec.dimensionTitle,
        state: { status: "error", message: `No ${spec.dimensionTitle} values for this period.` },
      },
      env,
    );
  }
  const keep =
    slices.length === MAX_SPLIT_CHILDREN + 1
      ? slices.length
      : Math.min(slices.length, MAX_SPLIT_CHILDREN);
  const ctx: ChildBuildContext = {
    parent,
    parentId,
    parentOrigin: splitCtx.origin,
    spec,
    result,
    metricCol,
    columns: [metricCol],
  };
  const children = slices.slice(0, keep).map((entry, idx) => buildSliceChild(ctx, entry, idx, env));
  if (additive && slices.length > keep) {
    children.push(buildOtherNode(ctx, slices.slice(keep), env));
  }
  return { ...parent, relation: additive ? "sum" : "directional", collapsed: false, children };
}

function applySplitState(
  node: DriverNode,
  id: string,
  ctx: { readonly origin: DriverNodeOrigin; readonly split: DriverNodeSplitState },
  env: SplitEnv,
): DriverNode {
  const { origin, split } = ctx;
  if (split.status === "loading") {
    return placeholderSplitResult(
      node,
      id,
      {
        suffix: "loading",
        label: `Splitting by ${split.spec.dimensionTitle}…`,
        state: { status: "loading" },
      },
      env,
    );
  }
  if (split.status === "error") {
    return placeholderSplitResult(
      node,
      id,
      {
        suffix: "error",
        label: split.spec.dimensionTitle,
        state: { status: "error", message: split.message, code: split.code },
      },
      env,
    );
  }
  return readySplitNode(node, id, { origin, split }, env);
}

function applyNode(
  node: DriverNode,
  path: readonly number[],
  origin: DriverNodeOrigin,
  env: SplitEnv,
): DriverNode {
  const id = driverNodeId(node, path);
  env.origins.set(id, origin);
  if (!origin.isAdHoc && !env.states.has(node.dataset)) {
    const base = env.baseStates.get(node.dataset);
    if (base !== undefined) {
      env.states.set(node.dataset, base);
    }
  }
  const split = env.splits.get(id);
  if (split !== undefined) {
    return applySplitState(node, id, { origin, split }, env);
  }
  if (node.children === undefined) {
    return node;
  }
  return {
    ...node,
    children: node.children.map((child, index) =>
      applyNode(
        child,
        [...path, index],
        { dataset: child.dataset, slice: [], isAdHoc: false, isRolledUpOther: false },
        env,
      ),
    ),
  };
}

/**
 * Replaces branches on nodes with active ad-hoc dimension splits, returning an effective
 * `DriverNode` tree, combined dataset state map, and origin metadata for each node.
 */
export function applyDriverSplits(
  root: DriverNode,
  datasetStates: ReadonlyMap<string, DriverDatasetState>,
  splits: ReadonlyMap<string, DriverNodeSplitState>,
): {
  readonly root: DriverNode;
  readonly datasetStates: ReadonlyMap<string, DriverDatasetState>;
  readonly origins: ReadonlyMap<string, DriverNodeOrigin>;
} {
  const env: SplitEnv = {
    baseStates: datasetStates,
    splits,
    states: new Map(datasetStates),
    origins: new Map(),
  };
  const effectiveRoot = applyNode(
    root,
    [],
    { dataset: root.dataset, slice: [], isAdHoc: false, isRolledUpOther: false },
    env,
  );
  return { root: effectiveRoot, datasetStates: env.states, origins: env.origins };
}
