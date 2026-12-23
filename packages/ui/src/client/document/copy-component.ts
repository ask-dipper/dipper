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
import {
  AreaChartIcon,
  BarChart3Icon,
  ChartLineIcon,
  GitForkIcon,
  HashIcon,
  MapIcon,
  ScatterChartIcon,
  Table2Icon,
  type LucideIcon,
} from "lucide-react";
import { freeName, nextBlockId } from "./blocks.ts";

type Dataset = NonNullable<App["datasets"]>[string];
type CubeDataset = Exclude<Dataset, { readonly source: "derived" }>;
type DatasetFilter = NonNullable<CubeDataset["filters"]>[number];
type MemberFilter = Extract<DatasetFilter, { readonly member: string }>;

export interface ComponentKind {
  readonly label: string;
  readonly icon: LucideIcon;
}

/** How the picker shows each kind it can copy, or undefined for a kind that isn't live data to copy. */
const COPYABLE: Readonly<Record<Component["type"], ComponentKind | undefined>> = {
  area: { label: "Area chart", icon: AreaChartIcon },
  bar: { label: "Bar chart", icon: BarChart3Icon },
  combo: { label: "Combo chart", icon: BarChart3Icon },
  driver_tree: undefined,
  dynamic_summary: undefined,
  kpi: { label: "KPI", icon: HashIcon },
  line: { label: "Line chart", icon: ChartLineIcon },
  markdown: undefined,
  map: { label: "US map", icon: MapIcon },
  sankey: { label: "Sankey", icon: GitForkIcon },
  scatter: { label: "Scatter plot", icon: ScatterChartIcon },
  section: undefined,
  stacked_area: { label: "Stacked area", icon: AreaChartIcon },
  stacked_bar: { label: "Stacked bar", icon: BarChart3Icon },
  table: { label: "Table", icon: Table2Icon },
};

/** The kind of a live data component another app can lend, or undefined for one not to copy. */
export function copyableKind(component: Component): ComponentKind | undefined {
  return placeholder.is(component) ? undefined : COPYABLE[component.type];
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

type Rename = (name: string) => string;

function withoutAt(component: Component): Component {
  const { at: _at, ...rest } = component;
  return rest;
}

function renameKpi(
  component: Extract<Component, { readonly type: "kpi"; readonly dataset: string }>,
  id: string,
  rename: Rename,
): Component {
  const { at: _at, ...base } = component;
  const { sparkline, compare } = base;
  return {
    ...base,
    id,
    dataset: rename(base.dataset),
    ...(typeof sparkline === "string" ? { sparkline: rename(sparkline) } : {}),
    ...(typeof compare === "object" && compare.dataset !== undefined
      ? { compare: { ...compare, dataset: rename(compare.dataset) } }
      : {}),
  };
}

function renameMap(component: MapComponent, id: string, rename: Rename): Component {
  const { at: _at, states, counties, ...base } = component;
  return {
    ...base,
    id,
    dataset: rename(base.dataset),
    ...(states ? { states: { ...states, dataset: rename(states.dataset) } } : {}),
    ...(counties ? { counties: { ...counties, dataset: rename(counties.dataset) } } : {}),
  };
}

function renameComponentDatasets(component: Component, id: string, rename: Rename): Component {
  if (component.type === "kpi" && !placeholder.is(component)) {
    return renameKpi(component, id, rename);
  }
  if (mapChart.is(component)) {
    return renameMap(component, id, rename);
  }
  const base = series.is(component) ? withoutSharedScale(component) : withoutAt(component);
  return readsDataset(base) ? { ...base, id, dataset: rename(base.dataset) } : { ...base, id };
}

/** Finds names in the target app for copied definitions, keeping the ones that had to change. */
function namesIn(existing: Readonly<Record<string, unknown>>) {
  const used = new Set(Object.keys(existing));
  const renames = new Map<string, string>();
  /** The name to add `definition` under, or undefined when the target already has it as it is. */
  const place = (name: string, definition: unknown): string | undefined => {
    if (JSON.stringify(existing[name]) === JSON.stringify(definition)) {
      return undefined;
    }
    const free = freeName(name, used);
    used.add(free);
    if (free !== name) {
      renames.set(name, free);
    }
    return free;
  };
  return { renames, place };
}

function planInputs(
  targetInputs: NonNullable<App["inputs"]>,
  sourceInputs: NonNullable<App["inputs"]>,
  needed: readonly string[],
): { readonly ops: AppOp[]; readonly renames: ReadonlyMap<string, string> } {
  const { renames, place } = namesIn(targetInputs);
  const ops = needed.flatMap((source): AppOp[] => {
    const input = sourceInputs[source];
    const name = input === undefined ? undefined : place(source, input);
    return input === undefined || name === undefined ? [] : [{ op: "input.add", name, input }];
  });
  return { ops, renames };
}

function planDatasets(
  targetDatasets: Readonly<Record<string, Dataset>>,
  sourceDatasets: Readonly<Record<string, Dataset>>,
  ordered: readonly string[],
  inputRenames: ReadonlyMap<string, string>,
): { readonly ops: AppOp[]; readonly renames: ReadonlyMap<string, string> } {
  const { renames, place } = namesIn(targetDatasets);
  const ops = ordered.flatMap((source): AppOp[] => {
    const original = sourceDatasets[source];
    if (original === undefined) {
      return [];
    }
    // Upstream datasets come first, so `renames` already holds the ones this dataset reads.
    const dataset = rewriteDataset(original, inputRenames, renames);
    const name = place(source, dataset);
    return name === undefined ? [] : [{ op: "dataset.add", name, dataset }];
  });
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
    freeName(req.component.id, usedComponentIds),
    (name) => datasets.renames.get(name) ?? name,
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
