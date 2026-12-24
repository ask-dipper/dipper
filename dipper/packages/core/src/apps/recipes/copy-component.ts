// Plans an independent live copy of a governed component from another app, with its Cube and
// derived datasets and its inputs, giving a new name to anything the target app already uses for
// something else. The browser draws the copy from the same plan before the server saves it.
import {
  compareDataset,
  datasetInputs,
  isDerived,
  mapChart,
  placeholder,
  readsDataset,
  rewriteDerivedSql,
  series,
  sparklineSource,
  upstreamTables,
  type App,
  type AppOp,
  type Component,
  type DerivedDataset,
  type MapComponent,
} from "@dipper/contracts";
import { freeName, renameInputs } from "../rename-inputs.ts";
import { placedComponents } from "../tree.ts";

type Dataset = NonNullable<App["datasets"]>[string];

/** The components that show live data and depend on nothing else in their app. */
export type CopyableComponent = Exclude<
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
  !NOT_COPYABLE.has(component.type) && !placeholder.is(component);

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

/**
 * The tables a derived dataset's SQL reads, and whether two of them are one dataset. The copy names
 * each table's own dataset in the SQL, except then, when the two tables must keep separate names.
 */
function tablesOf(datasets: Readonly<Record<string, Dataset>>, name: string) {
  const tables = upstreamTables(datasets, name);
  const twice = new Set(tables.map(({ source }) => source)).size < tables.length;
  return { tables, twice };
}

function collectDatasets(
  sourceDatasets: Readonly<Record<string, Dataset>>,
  component: Component,
): string[] {
  const needed = new Set<string>();
  const need = (name: string): void => {
    if (needed.has(name)) {
      return;
    }
    needed.add(name);
    const { tables, twice } = tablesOf(sourceDatasets, name);
    for (const { alias, source } of tables) {
      need(source);
      if (twice) {
        need(alias);
      }
    }
  };
  rootDatasetsOf(component).forEach(need);
  // Every dataset is declared below the ones it reads.
  return Object.keys(sourceDatasets).filter((name) => needed.has(name));
}

/** The SQL and its map of tables, reading the datasets under the names they are copied to. */
function rewriteDerived(
  { sources: _sources, ...dataset }: DerivedDataset,
  { tables, twice }: ReturnType<typeof tablesOf>,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): DerivedDataset {
  const copied = (name: string): string => datasetRenames.get(name) ?? name;
  const names = tables.map(({ alias, source }) => ({
    alias,
    table: copied(twice ? alias : source),
    source: copied(source),
  }));
  const moved = names.filter(({ alias, table }) => alias !== table);
  const mapped = names.filter(({ table, source }) => table !== source);
  return {
    ...dataset,
    ...(mapped.length === 0
      ? {}
      : { sources: Object.fromEntries(mapped.map(({ table, source }) => [table, source])) }),
    sql: rewriteDerivedSql(
      dataset.sql,
      inputRenames,
      new Map(moved.map(({ alias, table }) => [alias, table])),
    ),
  };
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
    const dataset = isDerived(original)
      ? rewriteDerived(original, tablesOf(sourceDatasets, source), inputRenames, renames)
      : renameInputs(original, inputRenames);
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
