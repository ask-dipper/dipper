// What a dataset reads: its inputs, so a page reruns a dataset only when one of them changes, and
// its Cube members. And what a component reads: its dataset, grouped by that dataset's dimensions.
import { filterLeaves } from "./filters.ts";
import { sqlInputs, upstreamsOf } from "./derived.ts";
import type { Component, DataComponent } from "./kinds/index.ts";
import type { Grouped } from "./kinds/parts.ts";
import { isDerived, parseRef, type CubeDataset, type Dataset } from "./schema.ts";

type Datasets = Readonly<Record<string, Dataset>>;

/** Whether the component draws a dataset's rows. Markdown, for one, reads a file instead. */
export function readsDataset(component: Component): component is DataComponent {
  return "dataset" in component;
}

/**
 * The members a dataset's rows are grouped by: its dimensions, then its time bucket, if any. None
 * for a derived dataset, whose SQL decides its rows.
 */
export function datasetGrouping(dataset: Dataset): string[] {
  if (isDerived(dataset)) {
    return [];
  }
  const { timeDimension } = dataset;
  return [
    ...(dataset.dimensions ?? []),
    ...(timeDimension?.granularity === undefined ? [] : [timeDimension.dimension]),
  ];
}

/** The parts of a Cube dataset a component is checked against. */
export function groupedOf(dataset: CubeDataset): Grouped {
  const { timeDimension } = dataset;
  return {
    grouping: datasetGrouping(dataset),
    measures: dataset.measures ?? [],
    filtered: filterLeaves(dataset.filters).map((filter) => filter.member),
    ...(timeDimension?.granularity === undefined ? {} : { time: timeDimension.dimension }),
  };
}

/** Every member the dataset names. None for a derived dataset, which names datasets instead. */
export function datasetMembers(dataset: Dataset): string[] {
  if (isDerived(dataset)) {
    return [];
  }
  return [
    ...(dataset.measures ?? []),
    ...(dataset.dimensions ?? []),
    ...(dataset.segments ?? []),
    ...(dataset.timeDimension === undefined ? [] : [dataset.timeDimension.dimension]),
    ...filterLeaves(dataset.filters).map((filter) => filter.member),
    ...(dataset.order ?? []).map(([member]) => member),
  ];
}

/**
 * The dataset's date input, then the inputs its filters name, each once. For a derived dataset,
 * the inputs its SQL names.
 */
export function datasetInputs(dataset: Dataset): string[] {
  if (isDerived(dataset)) {
    return sqlInputs(dataset.sql);
  }
  const refs = [
    dataset.timeDimension?.dateRange,
    ...filterLeaves(dataset.filters).flatMap((filter) => filter.values ?? []),
  ];
  return [...new Set(refs.flatMap((ref) => parseRef(ref)?.name ?? []))];
}

/** The dataset of that name, then every dataset it reads, through derived datasets to Cube's. */
function withUpstreams(datasets: Datasets, name: string): Dataset[] {
  const dataset = Object.hasOwn(datasets, name) ? datasets[name] : undefined;
  if (dataset === undefined) {
    return [];
  }
  // Upstreams are declared above, so this ends.
  const above = upstreamsOf(datasets, name).flatMap((each) => withUpstreams(datasets, each));
  return [dataset, ...above];
}

/** Every input the dataset's rows depend on: its own, and those of the datasets it reads. */
export function inputsRead(datasets: Datasets, name: string): string[] {
  return [...new Set(withUpstreams(datasets, name).flatMap(datasetInputs))];
}

/** Every Cube member the dataset's rows come from: its own, and those of the datasets it reads. */
export function membersRead(datasets: Datasets, name: string): string[] {
  return [...new Set(withUpstreams(datasets, name).flatMap(datasetMembers))];
}

/** The datasets a dataset reads, through derived datasets to Cube's, in the order declared. */
export function datasetsRead(datasets: Datasets, name: string): string[] {
  // Upstreams are declared above, so this ends.
  const read = new Set(
    upstreamsOf(datasets, name).flatMap((each) => [each, ...datasetsRead(datasets, each)]),
  );
  return Object.keys(datasets).filter((each) => read.has(each));
}
