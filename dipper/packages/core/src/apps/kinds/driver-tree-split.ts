// Pure, browser-safe transform expanding live ad-hoc dimension splits inside a driver tree.
import type { Column } from "../../cube/schema.ts";
import {
  formatCell,
  type FormatCell,
  driverNodeId,
  type DriverNode,
  type DatasetResult,
  type DatasetSlice,
} from "@dipper/contracts";
import { type DriverDatasetState, finiteNumber } from "./driver-tree-math.ts";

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

/** A node this far below the root, or further, can't be split. The root is at 0. */
export const MAX_SPLIT_DEPTH = 5;

interface SliceEntry {
  readonly rawValue: string | null;
  readonly label: string;
  readonly current: number | null;
  readonly prior: number | null;
  readonly sortScore: number;
}

interface SliceValue {
  readonly label: string;
  readonly value: number | null;
}

interface SplitEnv {
  readonly splits: ReadonlyMap<string, DriverNodeSplitState>;
  readonly states: Map<string, DriverDatasetState>;
  readonly origins: Map<string, DriverNodeOrigin>;
}

function dimensionDisplay(
  raw: FormatCell | undefined,
  dimCol: Column | undefined,
): { readonly key: string | null; readonly label: string } {
  if (raw === null || raw === undefined) {
    return { key: null, label: "(blank)" };
  }
  // Empty text is a slice of its own, since the filter for one finds no rows of the other.
  if (raw === "") {
    return { key: "", label: "(empty)" };
  }
  const key = String(raw);
  return { key, label: dimCol === undefined ? key : formatCell(raw, dimCol) };
}

function sumOf(a: number | null, b: number | null): number | null {
  return a === null || b === null ? (a ?? b) : a + b;
}

/** Visit current rows first so equally ranked slices keep their order in the result. */
function pairSlices(
  result: DatasetResult,
  dimension: string,
  field: string,
  additive: boolean,
): SliceEntry[] {
  const dimCol = result.columns.find((col) => col.name === dimension);
  const pairs = new Map<string | null, { current?: SliceValue; prior?: SliceValue }>();

  function collect(period: "current" | "prior", rows: DatasetResult["current"]["rows"]) {
    for (const row of rows) {
      const { key, label } = dimensionDisplay(row[dimension], dimCol);
      const pair = pairs.get(key) ?? {};
      const previous = pair[period];
      let value = finiteNumber(row[field]);
      if (previous !== undefined) {
        value = additive ? sumOf(previous.value, value) : null;
      }
      pair[period] = { label, value };
      pairs.set(key, pair);
    }
  }

  collect("current", result.current.rows);
  if (result.comparison !== null) {
    collect("prior", result.comparison.rows);
  }

  // A missing slice contributes zero to a sum. A present but empty value stays unknown.
  const missing = additive ? 0 : null;
  const missingPrior = result.comparison === null ? null : missing;
  const entries = Array.from(pairs, ([rawValue, pair]) => {
    const label = pair.current?.label ?? pair.prior?.label ?? "(blank)";
    const current = pair.current === undefined ? missing : pair.current.value;
    const prior = pair.prior === undefined ? missingPrior : pair.prior.value;
    const sortScore =
      current !== null && prior !== null ? Math.abs(current - prior) : Math.abs(current ?? 0);
    return { rawValue, label, current, prior, sortScore };
  });
  return entries.toSorted(
    (a, b) => b.sortScore - a.sortScore || Math.abs(b.current ?? 0) - Math.abs(a.current ?? 0),
  );
}

/**
 * Names a slice by what it is, not by its place, since places change with the split and the data.
 * What a page keeps by this ID, such as a trend or a nested split, then stays with its slice.
 */
export function driverSliceId(parentId: string, dimension: string, value: string | null): string {
  return `${parentId}__split__${JSON.stringify([dimension, value])}`;
}

interface ChildBuildContext {
  readonly parent: DriverNode;
  readonly parentId: string;
  readonly parentOrigin: DriverNodeOrigin;
  readonly spec: DriverNodeSplitSpec;
  readonly result: DatasetResult;
  readonly columns: DatasetResult["columns"];
}

function buildSliceDataset(
  { result: template, columns, parent }: ChildBuildContext,
  { current, prior }: Pick<SliceEntry, "current" | "prior">,
): DatasetResult {
  const { field } = parent;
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

function buildSliceChild(
  ctx: ChildBuildContext,
  entry: SliceEntry,
  index: number,
  env: SplitEnv,
): DriverNode {
  const { parent, parentId, parentOrigin, spec } = ctx;
  const childId = driverSliceId(parentId, spec.dimension, entry.rawValue);
  const dsKey = `__split__:${childId}`;
  env.states.set(dsKey, {
    status: "ready",
    result: buildSliceDataset(ctx, entry),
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
  const { parent, parentId, parentOrigin, result } = ctx;
  const otherId = `${parentId}__split__other`;
  const dsKey = `__split__:${otherId}`;
  const current = tail.reduce((acc, item) => acc + (item.current ?? 0), 0);
  const prior =
    result.comparison === null ? null : tail.reduce((acc, item) => acc + (item.prior ?? 0), 0);
  env.states.set(dsKey, {
    status: "ready",
    result: buildSliceDataset(ctx, { current, prior }),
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

function applySplitState(
  parent: DriverNode,
  parentId: string,
  { origin, split }: { readonly origin: DriverNodeOrigin; readonly split: DriverNodeSplitState },
  env: SplitEnv,
): DriverNode {
  const { spec } = split;
  function placeholder(state: Exclude<DriverDatasetState, { status: "ready" }>): DriverNode {
    const id = `${parentId}__split__${state.status}`;
    const dataset = `__split__:${id}`;
    const label =
      state.status === "loading" ? `Splitting by ${spec.dimensionTitle}…` : spec.dimensionTitle;
    env.states.set(dataset, state);
    return {
      ...parent,
      relation: "sum",
      collapsed: false,
      children: [{ id, label, dataset, field: parent.field }],
    };
  }

  if (split.status === "loading") {
    return placeholder({ status: "loading" });
  }
  if (split.status === "error") {
    return placeholder({ status: "error", message: split.message, code: split.code });
  }
  const { result } = split;
  const metricCol = result.columns.find((col) => col.name === parent.field);
  if (metricCol === undefined) {
    return placeholder({
      status: "error",
      message: `Field ${parent.field} missing from split result.`,
    });
  }
  const additive = metricCol.aggType === "sum" || metricCol.aggType === "count";
  const slices = pairSlices(result, spec.dimension, parent.field, additive);
  if (slices.length === 0) {
    return placeholder({
      status: "error",
      message: `No ${spec.dimensionTitle} values for this period.`,
    });
  }

  // With just one slice left over, show it by name instead of rolling it into Other.
  const keep = slices.length === MAX_SPLIT_CHILDREN + 1 ? slices.length : MAX_SPLIT_CHILDREN;
  const ctx: ChildBuildContext = {
    parent,
    parentId,
    parentOrigin: origin,
    spec,
    result,
    columns: [metricCol],
  };
  const children = slices.slice(0, keep).map((entry, idx) => buildSliceChild(ctx, entry, idx, env));
  if (additive && slices.length > keep) {
    children.push(buildOtherNode(ctx, slices.slice(keep), env));
  }
  return { ...parent, relation: additive ? "sum" : "directional", collapsed: false, children };
}

function applyNode(
  node: DriverNode,
  path: readonly number[],
  origin: DriverNodeOrigin,
  env: SplitEnv,
): DriverNode {
  const id = driverNodeId(node, path);
  env.origins.set(id, origin);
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
