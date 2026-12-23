// Plans an independent live copy of a governed component from another app, with its Cube and
// derived datasets and its inputs, giving a new name to anything the target app already uses for
// something else. The browser draws the copy from the same plan before the server saves it.
import {
  compareDataset,
  datasetInputs,
  datasetsRead,
  isDerived,
  mapChart,
  placeholder,
  readsDataset,
  rewriteDerivedSql,
  series,
  sparklineSource,
  type App,
  type AppOp,
  type Component,
  type MapComponent,
} from "@dipper/contracts";
import { placedComponents } from "../tree.ts";
import { uniqueName } from "./names.ts";

type Dataset = NonNullable<App["datasets"]>[string];
type CubeDataset = Exclude<Dataset, { readonly source: "derived" }>;
type DatasetFilter = NonNullable<CubeDataset["filters"]>[number];
type MemberFilter = Extract<DatasetFilter, { readonly member: string }>;

/** Whether a component from another app is a live data component suitable for copying. */
export function isCopyableComponent(component: Component): boolean {
  return (
    component.type !== "section" &&
    component.type !== "markdown" &&
    component.type !== "driver_tree" &&
    component.type !== "dynamic_summary" &&
    !placeholder.is(component)
  );
}

function rootDatasetsOf(component: Component): string[] {
  if (!readsDataset(component)) {
    return [];
  }
  const layers = mapChart.is(component)
    ? mapChart.layers(component).map(({ component: layer }) => layer.dataset)
    : [];
  const names = [
    component.dataset,
    ...layers,
    sparklineSource(component)?.dataset,
    compareDataset(component),
  ];
  return [...new Set(names.filter((name): name is string => name !== undefined))];
}

function collectDatasets(
  sourceDatasets: Readonly<Record<string, Dataset>>,
  component: Component,
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (name: string): void => {
    if (!seen.has(name) && Object.hasOwn(sourceDatasets, name)) {
      seen.add(name);
      ordered.push(name);
    }
  };
  for (const root of rootDatasetsOf(component)) {
    for (const upstream of datasetsRead(sourceDatasets, root)) {
      add(upstream);
    }
    add(root);
  }
  return ordered;
}

function rewriteInputRef(value: string, renames: ReadonlyMap<string, string>): string {
  if (!value.startsWith("$")) {
    return value;
  }
  const dot = value.indexOf(".");
  const name = dot === -1 ? value.slice(1) : value.slice(1, dot);
  const next = renames.get(name);
  if (next === undefined) {
    return value;
  }
  return dot === -1 ? `$${next}` : `$${next}${value.slice(dot)}`;
}

function rewriteLeaf(leaf: MemberFilter, renames: ReadonlyMap<string, string>): MemberFilter {
  if (leaf.values === undefined) {
    return leaf;
  }
  return {
    ...leaf,
    values: leaf.values.map((val) =>
      typeof val === "string" ? rewriteInputRef(val, renames) : val,
    ),
  };
}

function rewriteGroup<C>(
  node: MemberFilter | { and: C[] } | { or: C[] },
  renames: ReadonlyMap<string, string>,
  child: (item: C) => C,
): MemberFilter | { and: C[] } | { or: C[] } {
  if ("member" in node) {
    return rewriteLeaf(node, renames);
  }
  return "and" in node ? { and: node.and.map(child) } : { or: node.or.map(child) };
}

function rewriteFilter(filter: DatasetFilter, renames: ReadonlyMap<string, string>): DatasetFilter {
  return rewriteGroup(filter, renames, (l2) =>
    rewriteGroup(l2, renames, (l1) =>
      rewriteGroup(l1, renames, (leaf) => rewriteLeaf(leaf, renames)),
    ),
  );
}

function rewriteCubeDataset(
  dataset: CubeDataset,
  inputRenames: ReadonlyMap<string, string>,
): CubeDataset {
  const { timeDimension, filters, segmentInputs } = dataset;
  const dateRange = timeDimension?.dateRange;
  return {
    ...dataset,
    ...(timeDimension !== undefined && typeof dateRange === "string" && dateRange.startsWith("$")
      ? { timeDimension: { ...timeDimension, dateRange: rewriteInputRef(dateRange, inputRenames) } }
      : {}),
    ...(filters !== undefined
      ? { filters: filters.map((filter) => rewriteFilter(filter, inputRenames)) }
      : {}),
    ...(segmentInputs !== undefined
      ? { segmentInputs: segmentInputs.map((ref) => rewriteInputRef(ref, inputRenames)) }
      : {}),
  };
}

function rewriteDataset(
  dataset: Dataset,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): Dataset {
  if (inputRenames.size === 0 && datasetRenames.size === 0) {
    return dataset;
  }
  if (isDerived(dataset)) {
    return { ...dataset, sql: rewriteDerivedSql(dataset.sql, inputRenames, datasetRenames) };
  }
  return rewriteCubeDataset(dataset, inputRenames);
}

function withoutSharedScale(
  component: Extract<Component, { readonly y_axis?: unknown }>,
): Component {
  const { at: _at, y_axis: axis, ...rest } = component;
  if (axis === undefined || !("scale" in axis)) {
    return axis === undefined ? rest : { ...rest, y_axis: axis };
  }
  const { scale: _scale, ...ends } = axis;
  return Object.keys(ends).length === 0 ? rest : { ...rest, y_axis: ends };
}

function renameKpi(
  component: Extract<Component, { readonly type: "kpi"; readonly dataset: string }>,
  id: string,
  renames: ReadonlyMap<string, string>,
): Component {
  const { at: _at, ...base } = component;
  const dataset = renames.get(base.dataset) ?? base.dataset;
  const sparkline =
    typeof base.sparkline === "string"
      ? (renames.get(base.sparkline) ?? base.sparkline)
      : base.sparkline;
  const compare =
    typeof base.compare === "object" && base.compare.dataset !== undefined
      ? { ...base.compare, dataset: renames.get(base.compare.dataset) ?? base.compare.dataset }
      : base.compare;
  return {
    ...base,
    id,
    dataset,
    ...(sparkline === undefined ? {} : { sparkline }),
    ...(compare === undefined ? {} : { compare }),
  };
}

function renameMap(
  component: MapComponent,
  id: string,
  renames: ReadonlyMap<string, string>,
): Component {
  const { at: _at, states, counties, ...base } = component;
  const rename = (name: string) => renames.get(name) ?? name;
  return {
    ...base,
    id,
    dataset: rename(base.dataset),
    ...(states ? { states: { ...states, dataset: rename(states.dataset) } } : {}),
    ...(counties ? { counties: { ...counties, dataset: rename(counties.dataset) } } : {}),
  };
}

function renameComponentDatasets(
  component: Component,
  id: string,
  renames: ReadonlyMap<string, string>,
): Component {
  if (component.type === "kpi" && !placeholder.is(component)) {
    return renameKpi(component, id, renames);
  }
  if (mapChart.is(component)) {
    return renameMap(component, id, renames);
  }
  if (series.is(component)) {
    const cleaned = withoutSharedScale(component);
    return readsDataset(cleaned)
      ? { ...cleaned, id, dataset: renames.get(cleaned.dataset) ?? cleaned.dataset }
      : { ...cleaned, id };
  }
  const { at: _at, ...base } = component;
  if (readsDataset(base)) {
    return { ...base, id, dataset: renames.get(base.dataset) ?? base.dataset };
  }
  return { ...base, id };
}

function planInputs(
  targetInputs: Readonly<Record<string, NonNullable<App["inputs"]>[string]>>,
  sourceInputs: Readonly<Record<string, NonNullable<App["inputs"]>[string]>>,
  needed: readonly string[],
): { readonly ops: AppOp[]; readonly renames: Map<string, string> } {
  const ops: AppOp[] = [];
  const renames = new Map<string, string>();
  const used = new Set(Object.keys(targetInputs));
  for (const name of needed) {
    const sourceInput = sourceInputs[name];
    if (sourceInput === undefined) {
      continue;
    }
    const existing = targetInputs[name];
    if (existing !== undefined && JSON.stringify(existing) === JSON.stringify(sourceInput)) {
      continue;
    }
    const finalName = uniqueName(name, used);
    if (finalName !== name) {
      renames.set(name, finalName);
    }
    ops.push({ op: "input.add", name: finalName, input: sourceInput });
  }
  return { ops, renames };
}

function planDatasets(
  targetDatasets: Readonly<Record<string, Dataset>>,
  sourceDatasets: Readonly<Record<string, Dataset>>,
  ordered: readonly string[],
  inputRenames: ReadonlyMap<string, string>,
): { readonly ops: AppOp[]; readonly renames: Map<string, string> } {
  const ops: AppOp[] = [];
  const renames = new Map<string, string>();
  const used = new Set(Object.keys(targetDatasets));
  for (const name of ordered) {
    const sourceDataset = sourceDatasets[name];
    if (sourceDataset === undefined) {
      continue;
    }
    const rewritten = rewriteDataset(sourceDataset, inputRenames, renames);
    const existing = targetDatasets[name];
    if (existing !== undefined && JSON.stringify(existing) === JSON.stringify(rewritten)) {
      continue;
    }
    const finalName = uniqueName(name, used);
    if (finalName !== name) {
      renames.set(name, finalName);
    }
    ops.push({ op: "dataset.add", name: finalName, dataset: rewritten });
  }
  return { ops, renames };
}

/** What to copy, and the app it goes into. */
export interface CopyComponentRequest {
  readonly targetApp: App;
  readonly sourceApp: App;
  readonly component: Component;
  /** The copy's id. Left out, the component's own, with a number added when it is taken. */
  readonly id?: string | undefined;
}

export interface CopyComponentPlan {
  /** The `input.add` and `dataset.add` ops the copy needs first. */
  readonly ops: readonly AppOp[];
  /** The copy, with its new id and dataset names, and no place on a page yet. */
  readonly component: Component;
}

/** Plans the copy of `component` from `sourceApp` into `targetApp`, without placing it. */
export function planComponentCopy(req: CopyComponentRequest): CopyComponentPlan {
  const sourceDatasets = req.sourceApp.datasets ?? {};
  const orderedDatasets = collectDatasets(sourceDatasets, req.component);
  const neededInputs = [
    ...new Set(
      orderedDatasets.flatMap((name) => {
        const ds = sourceDatasets[name];
        return ds === undefined ? [] : datasetInputs(ds);
      }),
    ),
  ];
  const inputs = planInputs(req.targetApp.inputs ?? {}, req.sourceApp.inputs ?? {}, neededInputs);
  const datasets = planDatasets(
    req.targetApp.datasets ?? {},
    sourceDatasets,
    orderedDatasets,
    inputs.renames,
  );
  const used = new Set(placedComponents(req.targetApp).map(({ component }) => component.id));
  const id = req.id ?? uniqueName(req.component.id, used);
  return {
    ops: [...inputs.ops, ...datasets.ops],
    component: renameComponentDatasets(req.component, id, datasets.renames),
  };
}
