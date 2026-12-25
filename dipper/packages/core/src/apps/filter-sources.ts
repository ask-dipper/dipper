import {
  datasetInputs,
  datasetsRead,
  filterLeaves,
  parseRef,
  custom,
  driverTree,
  walkDriverNodes,
  kpi,
  namedReads,
  mapChart,
  isDateInputRef,
  comparesItself,
  isDerived,
  segmentOptions,
  type App,
  type Component,
  type CubeDataset,
  type CustomComponent,
  type Dataset,
  type DatasetFilter,
  type Input,
} from "@dipper/contracts";

interface Read {
  name: string;
  path: (string | number)[];
}

function customReads({ dataset, also = [] }: CustomComponent): Read[] {
  return [
    ...(dataset === undefined ? [] : [{ name: dataset, path: ["dataset"] }]),
    ...also.map((name, index) => ({ name, path: ["also", index] })),
  ];
}

export function cardReads(component: Component): Read[] {
  if (driverTree.is(component)) {
    return walkDriverNodes(component.root).map(({ node, path }) => ({
      name: node.dataset,
      path: ["root", ...path.flatMap((i) => ["children", i]), "dataset"],
    }));
  }
  if (custom.is(component)) {
    return customReads(component);
  }
  if (!("dataset" in component)) {
    return [];
  }
  return [{ name: component.dataset, path: ["dataset"] }, ...moreReads(component)];
}

/** The datasets the component's lines, scales, highlights and layers name. */
const extraReads = (component: Component): Read[] =>
  namedReads(component).flatMap(({ dataset, path }) =>
    path === undefined ? [] : [{ name: dataset, path: [...path] }],
  );

/** A map's other layers, what a KPI compares with and draws small, and where levels and layers come from. */
function moreReads(component: Component): Read[] {
  const reads = extraReads(component);
  if (mapChart.is(component)) {
    for (const key of ["states", "counties"] as const) {
      const layer = component[key];
      if (layer) {
        reads.push({ name: layer.dataset, path: [key, "dataset"] });
      }
    }
  }
  if (kpi.is(component)) {
    if (component.compare?.dataset !== undefined) {
      reads.push({ name: component.compare.dataset, path: ["compare", "dataset"] });
    }
    if (typeof component.sparkline === "string") {
      reads.push({ name: component.sparkline, path: ["sparkline"] });
    }
  }
  return reads;
}
export function sourceNames(app: App, component: Component): string[] {
  return [
    ...new Set(
      cardReads(component).flatMap(({ name }) => [name, ...datasetsRead(app.datasets ?? {}, name)]),
    ),
  ];
}
function references(dataset: CubeDataset, name: string) {
  return filterLeaves(dataset.filters).filter(
    (filter) => filter.values?.some((value) => parseRef(value)?.name === name) === true,
  );
}
type SavedOperator = Extract<DatasetFilter, { member: string }>["operator"];

/** A plain input value keeps each source's own comparison rather than overriding it. */
export function savedOperators(app: Pick<App, "datasets">, name: string): SavedOperator[] {
  const operators = Object.values(app.datasets ?? {}).flatMap((dataset) =>
    isDerived(dataset) ? [] : references(dataset, name).map((ref) => ref.operator),
  );
  return [...new Set(operators)];
}
export function operatorProtected(app: Pick<App, "datasets">, name: string): boolean {
  return Object.values(app.datasets ?? {}).some((dataset) => protectedRule(dataset, name));
}
function protectedRule(dataset: Dataset, name: string): boolean {
  if (!datasetInputs(dataset).includes(name)) {
    return false;
  }
  if (isDerived(dataset)) {
    return true;
  }
  const refs = references(dataset, name);
  return (
    refs.length > 1 ||
    refs.some((ref) => ref.values?.length !== 1 || dataset.filters?.includes(ref) !== true)
  );
}
export function mappingOf(dataset: Dataset, name: string, input: Input): string | null {
  if (isDerived(dataset)) {
    return null;
  }
  const ref = `$${name}`;
  if (input.type === "date_range") {
    return dataset.timeDimension?.dateRange === ref ? dataset.timeDimension.dimension : null;
  }
  if (segmentOptions(input)) {
    return dataset.segmentInputs?.includes(ref) === true ? "segments" : null;
  }
  return references(dataset, name)[0]?.member ?? null;
}
export function protection(
  app: App,
  component: Component,
  source: string,
  name: string,
  input: Input,
): string | undefined {
  const dataset = app.datasets?.[source];
  if (!dataset || isDerived(dataset)) {
    return "The calculation reads this filter directly.";
  }
  if (protectedRule(dataset, name)) {
    return "Part of a grouped or mixed restriction.";
  }
  if (input.type !== "date_range") {
    return undefined;
  }
  return dateProtection(dataset, name, app, component, source);
}
function dateProtection(
  dataset: CubeDataset,
  name: string,
  app: App,
  component: Component,
  source: string,
) {
  const time = dataset.timeDimension;
  if (time?.dateRange !== undefined && time.dateRange !== `$${name}`) {
    return !isDateInputRef(time.dateRange)
      ? "Uses a fixed date range."
      : "Already uses another date filter.";
  }
  if (references(dataset, name).length) {
    return "This query reads a date bound directly.";
  }
  if (
    time?.dateRange !== undefined &&
    sourceNames(app, component).some(
      (other) =>
        comparesItself(app.datasets?.[other]) &&
        (source === other || datasetsRead(app.datasets ?? {}, other).includes(source)),
    )
  ) {
    return "The comparison needs these dates.";
  }
  return undefined;
}
