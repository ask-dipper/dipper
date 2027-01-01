// References between an app's parts: datasets read inputs, and components read datasets.
import {
  filterLeaves,
  fixedDateRangeProblems,
  acceptsSegments,
  isDateInputRef,
  parseFixedDateRange,
  segmentOptions,
  Member,
  derivedProblems,
  readsDateRange,
  boundOf,
  mapChart,
  custom,
  driverTree,
  walkDriverNodes,
  NAME,
  NAME_LENGTH,
  type Bound,
  inputRefProblem,
  comparesItself,
  isDerived,
  parseRef,
  type App,
  type CubeDataset,
  type CustomComponent,
  type DataComponent,
  type Dataset,
  type Input,
  groupedOf,
  readsDataset,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Weekday } from "../dates/calendar.ts";
import { dateRangeProblems } from "../dates/expression.ts";
import { driverTreeProblems } from "./driver-tree-bindings.ts";
import { unbucketable } from "./sparkline.ts";
import { operatorProtected } from "./filter-sources.ts";
import { settingProblems } from "./filter-rule.ts";
import { placedComponents } from "./tree.ts";
import { compareProblems, namedReadProblems } from "./cell-problems.ts";
import { sparklineProblems } from "./sparkline.ts";

export function bindingProblems(app: App, weekStart: Weekday): string[] {
  const inputs = app.inputs ?? {};
  const datasets = app.datasets ?? {};
  return [
    ...Object.entries(inputs).flatMap(([name, input]) => [
      ...inputProblems(name, input, weekStart),
      ...(input.rule && operatorProtected(app, name)
        ? [`Input ${name} cannot change operators inside a calculation or grouped restrictions.`]
        : []),
    ]),
    ...Object.entries(datasets).flatMap(([name, dataset]) => [
      ...nameProblems("Dataset", name),
      ...(isDerived(dataset)
        ? [
            ...derivedProblems(name, datasets, inputs, { values: app.slides !== undefined }),
            ...derivedCompareProblems(name, datasets),
          ]
        : datasetProblems(name, dataset, inputs, weekStart)),
    ]),
    ...placedComponents(app).flatMap(({ component }) => {
      if (driverTree.is(component)) {
        return [
          ...driverTreeProblems(component, datasets, inputs),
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
      if (custom.is(component)) {
        return customProblems(component, app);
      }
      if (!readsDataset(component)) {
        return [];
      }
      const cards = mapChart.is(component)
        ? [component, ...mapChart.layers(component).map((layer) => layer.component)]
        : [component];
      return cards.flatMap((card) => {
        const bound = boundOf(card);
        return [...componentProblems(card, bound, datasets), ...bound.fieldProblems];
      });
    }),
    ...sparklineProblems(app),
    ...compareProblems(app),
    ...namedReadProblems(app),
  ];
}

/** The datasets and inputs a custom component names have to be the app's. */
function customProblems(component: CustomComponent, app: App): string[] {
  const { id, sets = [] } = component;
  const { datasets = {}, inputs = {} } = app;
  return [
    ...custom
      .datasets(component)
      .filter((name) => !Object.hasOwn(datasets, name))
      .map((name) => `${id} reads dataset ${name}, which the app doesn't declare.`),
    ...sets.flatMap((name) => {
      const input = Object.hasOwn(inputs, name) ? inputs[name] : undefined;
      if (input === undefined) {
        return [`${id} sets input ${name}, which the app doesn't declare.`];
      }
      return input.locked === true ? [`${id} sets input ${name}, which is locked.`] : [];
    }),
  ];
}

/** What's wrong with the name of an input, a dataset, or a hub filter. */
export function nameProblems(kind: string, name: string): string[] {
  return NAME.test(name) && name.length <= NAME_LENGTH
    ? []
    : [
        `${kind} name ${name} needs lowercase letters, digits, and underscores, starting with a letter.`,
      ];
}

function inputProblems(name: string, input: Input, weekStart: Weekday): string[] {
  const problems = [...nameProblems("Input", name), ...settingProblems(name, input)];
  const options = segmentOptions(input);
  if (options !== undefined) {
    problems.push(...segmentOptionsProblems(name, options));
  }
  if (input.type === "date_range" && input.default !== undefined) {
    problems.push(...dateRangeProblems(input.default, weekStart).map((p) => `Input ${name}: ${p}`));
  }
  if (input.type === "select" && Array.isArray(input.options) && input.default !== undefined) {
    const defaults = typeof input.default === "string" ? [input.default] : input.default;
    for (const choice of defaults) {
      if (!input.options.includes(choice)) {
        problems.push(`Input ${name}'s default, ${choice}, isn't one of its options.`);
      }
    }
  }
  return problems;
}

function segmentOptionsProblems(name: string, options: string[]): string[] {
  if (
    !options.every((option) => Value.Check(Member, option)) ||
    new Set(options.map((option) => option.split(".")[0])).size !== 1
  ) {
    return [`Input ${name} needs a list of named segments from one cube.`];
  }
  return [];
}

function segmentProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
): string[] {
  return (dataset.segmentInputs ?? []).flatMap((ref) => {
    const options = segmentOptions(inputs[ref.slice(1)]);
    if (options === undefined) {
      return [`Dataset ${name} needs a segment selection for ${ref}.`];
    }
    return options.every((member) => acceptsSegments(dataset, member))
      ? []
      : [`Dataset ${name} must read the same cube as ${ref} directly.`];
  });
}

/** A derived dataset's comparison comes from the dates of the datasets it reads. */
function derivedCompareProblems(
  name: string,
  datasets: Readonly<Record<string, Dataset>>,
): string[] {
  return comparesItself(datasets[name]) && !readsDateRange(datasets, name)
    ? [
        `Dataset ${name} compares periods, so a dataset it reads needs a timeDimension with a dateRange.`,
      ]
    : [];
}

function datasetProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
  weekStart: Weekday,
): string[] {
  const { measures = [], dimensions = [], timeDimension } = dataset;
  const problems: string[] = [];
  if (measures.length + dimensions.length === 0 && timeDimension?.granularity === undefined) {
    problems.push(`Dataset ${name} needs a measure, a dimension, or a time granularity.`);
  }
  return [
    ...problems,
    ...segmentProblems(name, dataset, inputs),
    ...dateProblems(name, dataset, inputs, weekStart),
    ...filterProblems(name, dataset, inputs),
  ];
}

function fixedDateProblems(
  name: string,
  dataset: CubeDataset,
  dateRange: NonNullable<CubeDataset["timeDimension"]>["dateRange"],
  weekStart: Weekday,
): string[] {
  if (dateRange === undefined) {
    return [];
  }
  const problems = fixedDateRangeProblems(dateRange, weekStart).map(
    (p) => `Dataset ${name}'s dateRange: ${p}`,
  );
  if (problems.length > 0) {
    return problems;
  }
  const parsed = parseFixedDateRange(dateRange);
  return dataset.compare === true && parsed?.compare === undefined
    ? [
        `Dataset ${name} sets compare: true with a fixed dateRange that has no compare period. Use a structured dateRange object with compare, or bind a date_range input.`,
      ]
    : [];
}

function dateProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
  weekStart: Weekday,
): string[] {
  const dateRange = dataset.timeDimension?.dateRange;
  if (dateRange === undefined) {
    return dataset.compare === true
      ? [`Dataset ${name} compares periods, so its timeDimension needs a dateRange.`]
      : [];
  }
  if (isDateInputRef(dateRange)) {
    return inputs[dateRange.slice(1)]?.type === "date_range"
      ? []
      : [`Dataset ${name}'s dateRange, ${dateRange}, isn't a date_range input.`];
  }
  return fixedDateProblems(name, dataset, dateRange, weekStart);
}

function filterProblems(
  name: string,
  dataset: CubeDataset,
  inputs: Readonly<Record<string, Input>>,
): string[] {
  return filterLeaves(dataset.filters).flatMap((filter) =>
    (filter.values ?? []).flatMap((value) => {
      if (typeof value !== "string") {
        return [];
      }
      const problem = valueProblem(value, inputs, filter.operator);
      return problem === undefined ? [] : [`Dataset ${name}'s filter value ${value} ${problem}.`];
    }),
  );
}

/** A filter value names a select or number input, or a date range's start or end. */
function valueProblem(
  value: string,
  inputs: Readonly<Record<string, Input>>,
  operator: string,
): string | undefined {
  if (!value.startsWith("$")) {
    return undefined;
  }
  const ref = parseRef(value);
  if (ref === undefined) {
    return "doesn't name an input";
  }
  const input = Object.hasOwn(inputs, ref.name) ? inputs[ref.name] : undefined;
  if (segmentOptions(input) !== undefined) {
    return "belongs in segmentInputs";
  }
  if (
    input?.type === "select" &&
    input.multiple === true &&
    operator !== "equals" &&
    operator !== "notEquals"
  ) {
    return "needs an equals or notEquals filter because the input can hold several values";
  }
  return inputRefProblem(ref, inputs);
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
  // A derived dataset's columns are whatever its SQL or function returns, known only once it runs.
  if (isDerived(dataset)) {
    return bound.derivedProblems;
  }
  const fields = new Set([
    ...(dataset.measures ?? []),
    ...(dataset.dimensions ?? []),
    ...(dataset.timeDimension === undefined ? [] : [dataset.timeDimension.dimension]),
  ]);
  const bucketed = bucketedColumn(dataset);
  const missing = bound.fields
    .filter((field) => !fields.has(field))
    .map((field) =>
      field === bucketed?.column
        ? `${component.id} shows ${field}, which dataset ${component.dataset} returns for ${bucketed.dimension}: name ${bucketed.dimension} instead.`
        : `${component.id} shows ${field}, which dataset ${component.dataset} doesn't have.`,
    );
  if (missing.length > 0) {
    return missing;
  }
  return bound.datasetProblems(groupedOf(dataset));
}

/** The column a dataset's time dimension comes back as, such as orders.ordered_at.month. */
function bucketedColumn(
  dataset: CubeDataset,
): { readonly column: string; readonly dimension: string } | undefined {
  const { dimension, granularity } = dataset.timeDimension ?? {};
  return dimension === undefined || granularity === undefined
    ? undefined
    : { column: `${dimension}.${granularity}`, dimension };
}
