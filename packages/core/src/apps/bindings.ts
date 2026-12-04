// References between an app's parts: datasets read inputs, and components read datasets.
import type { Weekday } from "../dates/calendar.ts";
import { dateRangeProblems } from "../dates/expression.ts";
import { derivedProblems, readsDateRange } from "./derived.ts";
import { driverTreeProblems } from "./driver-tree-bindings.ts";
import { boundOf } from "./kinds/index.ts";
import { driverTree, walkDriverNodes } from "./kinds/driver-tree.ts";
import { unbucketable } from "./sparkline.ts";
import { NAME, NAME_LENGTH, type Bound } from "./kinds/parts.ts";
import { groupedOf, readsDataset } from "./reads.ts";
import {
  inputRefProblem,
  isDerived,
  parseRef,
  type App,
  type CubeDataset,
  type DataComponent,
  type Dataset,
  type Input,
} from "./schema.ts";
import { placedComponents } from "./tree.ts";
import { compareProblems } from "./kpi-compare.ts";
import { sparklineProblems } from "./sparkline.ts";

export function bindingProblems(app: App, weekStart: Weekday): string[] {
  const inputs = app.inputs ?? {};
  const datasets = app.datasets ?? {};
  return [
    ...Object.entries(inputs).flatMap(([name, input]) => inputProblems(name, input, weekStart)),
    ...Object.entries(datasets).flatMap(([name, dataset]) => [
      ...nameProblems("Dataset", name),
      ...(isDerived(dataset)
        ? [...derivedProblems(name, datasets, inputs), ...derivedCompareProblems(name, datasets)]
        : datasetProblems(name, dataset, inputs)),
    ]),
    ...placedComponents(app).flatMap(({ component }) => {
      if (driverTree.is(component)) {
        return [
          ...driverTreeProblems(component, datasets),
          ...walkDriverNodes(component.root).flatMap(({ id, node }) => {
            if (node.sparkline !== true || !Object.hasOwn(datasets, node.dataset)) {
              return [];
            }
            const dataset = datasets[node.dataset];
            const problem = dataset === undefined ? undefined : unbucketable(node.dataset, dataset);
            return problem === undefined
              ? []
              : [`${component.id}'s node ${id} sets sparkline, ${problem}`];
          }),
        ];
      }
      if (!readsDataset(component)) {
        return [];
      }
      const bound = boundOf(component);
      return [...componentProblems(component, bound, datasets), ...bound.fieldProblems];
    }),
    ...sparklineProblems(app),
    ...compareProblems(app),
  ];
}

function nameProblems(kind: string, name: string): string[] {
  return NAME.test(name) && name.length <= NAME_LENGTH
    ? []
    : [
        `${kind} name ${name} needs lowercase letters, digits, and underscores, starting with a letter.`,
      ];
}

function inputProblems(name: string, input: Input, weekStart: Weekday): string[] {
  const problems = nameProblems("Input", name);
  if (input.type === "date_range" && input.default !== undefined) {
    problems.push(...dateRangeProblems(input.default, weekStart).map((p) => `Input ${name}: ${p}`));
  }
  if (input.type === "select" && Array.isArray(input.options) && input.default !== undefined) {
    if (!input.options.includes(input.default)) {
      problems.push(`Input ${name}'s default, ${input.default}, isn't one of its options.`);
    }
  }
  return problems;
}

/** A derived dataset's comparison comes from the dates of the datasets it reads. */
function derivedCompareProblems(
  name: string,
  datasets: Readonly<Record<string, Dataset>>,
): string[] {
  return datasets[name]?.compare === true && !readsDateRange(datasets, name)
    ? [
        `Dataset ${name} compares periods, so a dataset it reads needs a timeDimension with a dateRange.`,
      ]
    : [];
}

function datasetProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
): string[] {
  const { measures = [], dimensions = [], timeDimension } = dataset;
  const problems: string[] = [];
  if (measures.length + dimensions.length === 0 && timeDimension?.granularity === undefined) {
    problems.push(`Dataset ${name} needs a measure, a dimension, or a time granularity.`);
  }
  return [
    ...problems,
    ...dateProblems(name, dataset, inputs),
    ...filterProblems(name, dataset, inputs),
  ];
}

function dateProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
): string[] {
  const dateRange = dataset.timeDimension?.dateRange;
  if (dateRange === undefined) {
    return dataset.compare === true
      ? [`Dataset ${name} compares periods, so its timeDimension needs a dateRange.`]
      : [];
  }
  return inputs[dateRange.slice(1)]?.type === "date_range"
    ? []
    : [`Dataset ${name}'s dateRange, ${dateRange}, isn't a date_range input.`];
}

function filterProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
): string[] {
  const values = (dataset.filters ?? []).flatMap((filter) => filter.values ?? []);
  const texts = values.filter((value) => typeof value === "string");
  return texts.flatMap((value) => {
    const problem = valueProblem(value, inputs);
    return problem === undefined ? [] : [`Dataset ${name}'s filter value ${value} ${problem}.`];
  });
}

/** A filter value names a select or number input, or a date range's start or end. */
function valueProblem(value: string, inputs: Readonly<Record<string, Input>>): string | undefined {
  if (!value.startsWith("$")) {
    return undefined;
  }
  const ref = parseRef(value);
  return ref === undefined ? "doesn't name an input" : inputRefProblem(ref, inputs);
}

function componentProblems(
  component: DataComponent,
  bound: Bound<unknown>,
  datasets: Readonly<Record<string, Dataset>>,
): string[] {
  const dataset = datasets[component.dataset];
  if (dataset === undefined) {
    return [`${component.id} reads dataset ${component.dataset}, which the app doesn't declare.`];
  }
  // A derived dataset's columns are whatever its SQL returns, known only once it runs.
  if (isDerived(dataset)) {
    return bound.derivedProblems;
  }
  const fields = new Set([
    ...(dataset.measures ?? []),
    ...(dataset.dimensions ?? []),
    ...(dataset.timeDimension === undefined ? [] : [dataset.timeDimension.dimension]),
  ]);
  const missing = bound.fields
    .filter((field) => !fields.has(field))
    .map(
      (field) => `${component.id} shows ${field}, which dataset ${component.dataset} doesn't have.`,
    );
  if (missing.length > 0) {
    return missing;
  }
  return bound.datasetProblems(groupedOf(dataset));
}
