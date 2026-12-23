// Plans an independent live copy of a governed component from another app into a document app,
// bringing along its Cube/derived datasets and inputs while resolving name collisions cleanly.
import {
  compareDataset,
  datasetInputs,
  datasetsRead,
  isDerived,
  placeholder,
  placedComponents,
  readsDataset,
  rewriteDerivedSql,
  series,
  sparklineSource,
  mapChart,
  type MapComponent,
  type App,
  type AppOp,
  type Component,
  type DocumentBlock,
} from "@dipper/core/browser";
import { nextBlockId } from "./blocks.ts";

type Dataset = NonNullable<App["datasets"]>[string];
type CubeDataset = Exclude<Dataset, { readonly source: "derived" }>;
type DatasetFilter = NonNullable<CubeDataset["filters"]>[number];
type MemberFilter = Extract<DatasetFilter, { readonly member: string }>;

const KIND_LABELS: Readonly<Record<Component["type"], string>> = {
  area: "Area chart",
  bar: "Bar chart",
  combo: "Combo chart",
  custom: "Custom component",
  driver_tree: "Driver tree",
  dynamic_summary: "Summary",
  kpi: "KPI",
  line: "Line chart",
  markdown: "Note",
  map: "US map",
  sankey: "Sankey",
  scatter: "Scatter plot",
  section: "Section",
  stacked_area: "Stacked area",
  stacked_bar: "Stacked bar",
  table: "Table",
};

/** Whether a component from another app is a live data component suitable for copying. */
export function isCopyableComponent(component: Component): boolean {
  return (
    component.type !== "section" &&
    component.type !== "markdown" &&
    component.type !== "driver_tree" &&
    // Its code belongs to its app.
    component.type !== "custom" &&
    component.type !== "dynamic_summary" &&
    !placeholder.is(component)
  );
}

/** Human-readable label for a component's visualization kind. */
export function componentKindLabel(type: Component["type"]): string {
  return KIND_LABELS[type];
}

function uniqueName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  let candidate = `${base}_${String(n)}`;
  while (used.has(candidate)) {
    n += 1;
    candidate = `${base}_${String(n)}`;
  }
  used.add(candidate);
  return candidate;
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

export interface CopyComponentRequest {
  readonly targetApp: App;
  readonly targetBlocks: readonly DocumentBlock[];
  readonly sourceApp: App;
  readonly component: Component;
  readonly insertIndex: number;
  readonly replaceEmpty: boolean;
}

export interface CopyComponentPlan {
  readonly ops: readonly AppOp[];
  readonly block: Extract<DocumentBlock, { type: "component" }>;
}

/**
 * Builds the ordered list of `input.add`, `dataset.add`, and `document.block.*` ops needed to
 * insert an independent live copy of `component` from `sourceApp` into `targetApp`.
 */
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
  const usedComponentIds = new Set(
    placedComponents(req.targetApp).map(({ component }) => component.id),
  );
  const copiedComponent = renameComponentDatasets(
    req.component,
    uniqueName(req.component.id, usedComponentIds),
    datasets.renames,
  );
  const block: Extract<DocumentBlock, { type: "component" }> = {
    id: nextBlockId(req.targetBlocks),
    type: "component",
    component: copiedComponent,
  };
  const existing = req.replaceEmpty ? req.targetBlocks[req.insertIndex] : undefined;
  const blockOps: AppOp[] =
    existing !== undefined
      ? [
          { op: "document.block.remove", id: existing.id },
          { op: "document.block.add", position: req.insertIndex, block },
        ]
      : [{ op: "document.block.add", position: req.insertIndex + 1, block }];
  return { ops: [...inputs.ops, ...datasets.ops, ...blockOps], block };
}
