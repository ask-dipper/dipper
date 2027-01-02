// Plans an independent live copy of a governed component from another app, with its Cube and
// derived datasets and its inputs, giving a new name to anything the target app already uses for
// something else.
import {
  compareDataset,
  datasetInputs,
  datasetsRead,
  isDerived,
  namedReads,
  mapChart,
  readsDataset,
  renameNamedReads,
  rewriteDerivedSql,
  series,
  sparklineSource,
  upstreamsOf,
  type App,
  type AppOp,
  type Component,
  type MapComponent,
  type SqlDataset,
} from "@dipper/contracts";
import { CommandError } from "../../errors.ts";
import { freeName, renameFunctionReads, renameInputs } from "../rename-inputs.ts";
import { placedComponents } from "../tree.ts";

type Dataset = NonNullable<App["datasets"]>[string];

/** The components that show live data and depend on nothing else in their app. */
type CopyableComponent = Exclude<
  Component,
  // A custom component's code belongs to its app.
  { readonly type: "custom" | "driver_tree" | "dynamic_summary" | "markdown" | "section" }
>;

const NOT_COPYABLE: ReadonlySet<Component["type"]> = new Set([
  "custom",
  "driver_tree",
  "dynamic_summary",
  "markdown",
  "section",
]);

/** Whether another app can take a live copy of the component. */
export const isCopyableComponent = (component: Component): component is CopyableComponent =>
  !NOT_COPYABLE.has(component.type);

export function rootDatasetsOf(component: Component): string[] {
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
    ...namedReads(component).map(({ dataset }) => dataset),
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

function rewriteDataset(
  dataset: Dataset,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): Dataset {
  if (inputRenames.size === 0 && datasetRenames.size === 0 && !("sources" in dataset)) {
    return dataset;
  }
  // A dashboard takes neither of a notebook's own kinds, and a notebook's are never copied from.
  if (dataset.source === "warehouse" || dataset.source === "python") {
    return dataset;
  }
  if (dataset.source === "function") {
    return renameFunctionReads(dataset, inputRenames, datasetRenames);
  }
  if (isDerived(dataset)) {
    return namedSql(dataset, inputRenames, datasetRenames);
  }
  return renameInputs(dataset, inputRenames);
}

/**
 * Refuses SQL that reads one dataset under two names. Naming it twice would join it with itself, and
 * mix up which one each column is from.
 */
function requireDistinct(datasets: Readonly<Record<string, Dataset>>, name: string): void {
  const sources = datasets[name]?.source === "derived" ? upstreamsOf(datasets, name) : [];
  const twice = sources.find((source, index) => sources.indexOf(source) !== index);
  if (twice !== undefined) {
    throw new CommandError(
      "invalid_input",
      `The chart can't be copied: its dataset ${name} reads ${twice} under two names, because its filters make two of the datasets in its SQL the same.`,
    );
  }
}

/**
 * The SQL naming each dataset it reads as the copy has it. One that `sources` reads under another
 * dataset's name is named itself, since the app copied to may not have that other dataset.
 */
function namedSql(
  { sources = {}, ...dataset }: SqlDataset,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): SqlDataset {
  const redirected = Object.entries(sources).map(
    ([alias, source]) => [alias, datasetRenames.get(source) ?? source] as const,
  );
  const names = new Map([...datasetRenames, ...redirected]);
  return { ...dataset, sql: rewriteDerivedSql(dataset.sql, inputRenames, names) };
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

function renameComponentDatasets(copied: Component, id: string, rename: Rename): Component {
  const component = renameNamedReads(copied, rename);
  if (component.type === "kpi") {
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
    requireDistinct(sourceDatasets, source);
    // Upstream datasets come first, so `renames` already holds the ones this dataset reads.
    const dataset = rewriteDataset(original, inputRenames, renames);
    const name = place(source, dataset);
    return name === undefined ? [] : [{ op: "dataset.add", name, dataset }];
  });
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
  const id = req.id ?? freeName(req.component.id, used);
  return {
    ops: [...inputs.ops, ...datasets.ops],
    component: renameComponentDatasets(
      req.component,
      id,
      (name) => datasets.renames.get(name) ?? name,
    ),
  };
}
