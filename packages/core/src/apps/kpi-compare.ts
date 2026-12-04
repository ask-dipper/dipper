// A KPI's `compare` (concept/apps.md#components): the value its number is compared with, in place
// of the date filter's comparison period. It reads a cell of a dataset the app declares, the KPI's
// own unless it names another, or holds a fixed number. This checks that it names one real thing.
import { compareSource, kpi, type KpiCompare } from "./kinds/kpi.ts";
import { isDerived, type App, type Component, type Dataset } from "./schema.ts";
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
  const { dataset: name, field, row } = source;
  const dataset = Object.hasOwn(datasets, name) ? datasets[name] : undefined;
  if (dataset === undefined) {
    return [`${id}'s compare reads dataset ${name}, which the app doesn't declare.`];
  }
  if (name === component.dataset && field === component.field && row === 0) {
    return [`${id}'s compare reads the KPI's own number, so there is nothing to compare.`];
  }
  return missingField(dataset, field)
    ? [`${id}'s compare reads ${field}, which dataset ${name} doesn't have.`]
    : [];
}

/** Whether a Cube dataset lacks the column. A derived dataset's are known only once its SQL runs. */
function missingField(dataset: Dataset, field: string): boolean {
  if (isDerived(dataset)) {
    return false;
  }
  return ![...(dataset.measures ?? []), ...(dataset.dimensions ?? [])].includes(field);
}
