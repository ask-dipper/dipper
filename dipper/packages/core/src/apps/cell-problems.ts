// The cells of the app's datasets that a component reads a number from: a KPI's `compare`
// (concept/apps.md#components), and a chart's or a table's lines, scales and highlights
// (concept/apps.md#numbers-from-data). This checks that each names one real thing.
import {
  compareSource,
  kpi,
  levelCells,
  type KpiCompare,
  isDerived,
  type App,
  type Component,
  type Dataset,
} from "@dipper/contracts";
import { placedComponents } from "./tree.ts";

type KpiComponent = Extract<Component, { type: "kpi" }>;
type Datasets = Readonly<Record<string, Dataset>>;

/** What is wrong with each KPI's `compare` in the app. */
export function compareProblems(app: App): string[] {
  const datasets = app.datasets ?? {};
  return placedComponents(app).flatMap(({ component }) =>
    kpi.is(component) && component.compare !== undefined
      ? kpiCompareProblems(component, component.compare, datasets)
      : [],
  );
}

/** What is wrong with each cell a chart or a table reads a number from. */
export function levelProblems(app: App): string[] {
  const datasets = app.datasets ?? {};
  return placedComponents(app).flatMap(({ component }) =>
    levelCells(component).flatMap((cell) =>
      cellProblems(`${component.id} reads ${cell.what} from`, cell, datasets),
    ),
  );
}

/** A cell is in a dataset the app declares, in a column it has. `reads` starts the sentence. */
function cellProblems(
  reads: string,
  { dataset: name, field }: { readonly dataset: string; readonly field: string },
  datasets: Datasets,
): string[] {
  const dataset = Object.hasOwn(datasets, name) ? datasets[name] : undefined;
  if (dataset === undefined) {
    return [`${reads} dataset ${name}, which the app doesn't declare.`];
  }
  return missingField(dataset, field)
    ? [`${reads} ${field}, which dataset ${name} doesn't have.`]
    : [];
}

function kpiCompareProblems(
  component: KpiComponent,
  compare: KpiCompare,
  datasets: Datasets,
): string[] {
  const { id } = component;
  const named = [compare.field, compare.dataset, compare.row].filter((part) => part !== undefined);
  if (compare.value !== undefined) {
    return named.length === 0
      ? []
      : [`${id}'s compare has a value, so it takes no field, dataset, or row.`];
  }
  if (named.length === 0) {
    return [
      `${id}'s compare needs a field, a dataset, a row, or a value to say what the number is compared with.`,
    ];
  }
  return sourceProblems(component, datasets);
}

/** A comparison read from a dataset names one the app declares, a column it has, and another cell. */
function sourceProblems(component: KpiComponent, datasets: Datasets): string[] {
  const { id } = component;
  const source = compareSource(component);
  if (source === undefined || "value" in source) {
    return [];
  }
  const { dataset, field, row } = source;
  return dataset === component.dataset && field === component.field && row === 0
    ? [`${id}'s compare reads the KPI's own number, so there is nothing to compare.`]
    : cellProblems(`${id}'s compare reads`, source, datasets);
}

/** Whether a Cube dataset lacks the column. A derived dataset's are known only once it runs. */
function missingField(dataset: Dataset, field: string): boolean {
  if (isDerived(dataset)) {
    return false;
  }
  return ![...(dataset.measures ?? []), ...(dataset.dimensions ?? [])].includes(field);
}
