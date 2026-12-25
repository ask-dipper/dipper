// What a dataset reads: its inputs, so a page reruns a dataset only when one of them changes, and
// its Cube members. And what a component reads: its dataset, grouped by that dataset's dimensions.
import { filterLeaves } from "./filters.ts";
import { functionInputs, sqlInputs, walkDatasets } from "./derived.ts";
import { custom } from "./kinds/custom.ts";
import type { Component, DataComponent } from "./kinds/index.ts";
import type { Grouped } from "./kinds/parts.ts";
import { isDerived, isPython, parseRef, type CubeDataset, type Dataset } from "./schema.ts";

type Datasets = Readonly<Record<string, Dataset>>;

/**
 * Whether Dipper draws the component from a dataset's rows. Markdown, for one, reads a file instead,
 * and a custom component's own code decides what it does with its datasets.
 */
export function readsDataset(component: Component): component is DataComponent {
  return "dataset" in component && !custom.is(component);
}

/**
 * The members a dataset's rows are grouped by: its dimensions, then its time bucket, if any. None
 * for a derived dataset, whose SQL or function decides its rows.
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

/** Only direct reads of one cube can take its optional segment filters. */
export function acceptsSegments(dataset: Dataset, member: string): boolean {
  if (isDerived(dataset)) {
    return false;
  }
  const measures = dataset.measures ?? [];
  const fields =
    measures.length > 0
      ? measures
      : [
          ...(dataset.dimensions ?? []),
          ...(dataset.timeDimension ? [dataset.timeDimension.dimension] : []),
        ];
  const prefix = member.slice(0, member.indexOf(".") + 1);
  return fields.length > 0 && fields.every((field) => field.startsWith(prefix));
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
 * the inputs its SQL or its function's arguments name.
 */
export function datasetInputs(dataset: Dataset): string[] {
  if (isDerived(dataset)) {
    if (dataset.source === "warehouse") {
      return [];
    }
    return isPython(dataset) ? functionInputs(dataset) : sqlInputs(dataset.sql);
  }
  const refs = [
    dataset.timeDimension?.dateRange,
    ...(dataset.segmentInputs ?? []),
    ...filterLeaves(dataset.filters).flatMap((filter) => filter.values ?? []),
  ];
  return [...new Set(refs.flatMap((ref) => parseRef(ref)?.name ?? []))];
}

/** Every input the dataset's rows depend on: its own, and those of the datasets it reads. */
export function inputsRead(datasets: Datasets, name: string): string[] {
  const inputs = Array.from(walkDatasets(datasets, name), ([, dataset]) => datasetInputs(dataset));
  return [...new Set(inputs.flat())];
}

/** Every Cube member the dataset's rows come from: its own, and those of the datasets it reads. */
export function membersRead(datasets: Datasets, name: string): string[] {
  const members = Array.from(walkDatasets(datasets, name), ([, dataset]) =>
    datasetMembers(dataset),
  );
  return [...new Set(members.flat())];
}

/** The datasets a dataset reads, through derived datasets to Cube's, in the order declared. */
export function datasetsRead(datasets: Datasets, name: string): string[] {
  const read = new Set(Array.from(walkDatasets(datasets, name), ([upstream]) => upstream));
  read.delete(name);
  return Object.keys(datasets).filter((each) => read.has(each));
}
