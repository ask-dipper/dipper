// A KPI's sparkline (concept/apps.md#components): the small line under its number.
// `sparkline: true` reads the KPI's own dataset split into buckets over its dates, a day, week, or
// month each by how long the dates are, and `sparkline: <dataset>` reads a dataset the app
// declares. The number never comes from the line's points, so a rate or an average stays as the
// model defines it.
import { Value } from "typebox/value";
import { daysBetween, type Unit } from "../dates/calendar.ts";
import {
  type Resolved,
  kpi,
  sparklineSource,
  isDerived,
  type App,
  type Component,
  type CubeDataset,
  type Dataset,
} from "@dipper/contracts";
import { placedComponents } from "./tree.ts";

/** The longest dates drawn a day at a time, and then a week at a time. Longer ones are months. */
const DAYS_BY_DAY = 31;
const DAYS_BY_WEEK = 182;

/**
 * The bucket for a line over these dates: a day for a month or less, a week for half a year or
 * less, and otherwise a month, as for open-ended dates or no date filter at all.
 */
export function sparklineBucket(dates: Resolved | null): Unit {
  const days = dates === null ? null : lengthOf(dates);
  if (days === null || days > DAYS_BY_WEEK) {
    return "month";
  }
  return days > DAYS_BY_DAY ? "week" : "day";
}

/** The days from the first date kept to the last, or null when the dates have no two ends. */
function lengthOf(dates: Resolved): number | null {
  if (dates.match !== "in" || dates.spans.length === 0) {
    return null;
  }
  const starts = dates.spans.map((span) => span.start);
  const ends = dates.spans.map((span) => span.end);
  if (starts.includes(null) || ends.includes(null)) {
    return null;
  }
  const first = starts.filter((day) => day !== null).toSorted()[0];
  const last = ends
    .filter((day) => day !== null)
    .toSorted()
    .at(-1);
  return first === undefined || last === undefined ? null : daysBetween(first, last);
}

/**
 * The dataset split into buckets of that unit over its dates, in date order. Its limit and order
 * were for its one row.
 */
export function bucketed(dataset: CubeDataset, unit: Unit): CubeDataset {
  const { limit: _limit, order: _order, ...rest } = dataset;
  const { timeDimension } = rest;
  return timeDimension === undefined
    ? rest
    : { ...rest, timeDimension: { ...timeDimension, granularity: unit } };
}

/** Why a dataset can't be split into buckets for `sparkline: true`, or undefined when it can. */
export function unbucketable(name: string, dataset: Dataset): string | undefined {
  if (isDerived(dataset)) {
    return `dataset ${name} is derived, and Dipper can't split SQL by date. Name a dataset for the sparkline instead, such as one with the same SQL over rows by day.`;
  }
  if (dataset.timeDimension === undefined) {
    return `dataset ${name} has no timeDimension to split by date.`;
  }
  if (dataset.timeDimension.granularity !== undefined) {
    return `dataset ${name} is already grouped by ${dataset.timeDimension.granularity}, so it has more than one row for the number.`;
  }
  if ((dataset.dimensions ?? []).length > 0) {
    return `dataset ${name} is grouped by ${(dataset.dimensions ?? []).join(", ")}, so its sparkline would be a line for each group.`;
  }
  return undefined;
}

type KpiComponent = Extract<Component, { type: "kpi" }>;
type Datasets = Readonly<Record<string, Dataset>>;

/** What is wrong with each KPI's sparkline in the app. */
export function sparklineProblems(app: App): string[] {
  const datasets = app.datasets ?? {};
  return placedComponents(app).flatMap(({ component }) =>
    kpi.is(component) ? kpiSparklineProblems(component, datasets) : [],
  );
}

function kpiSparklineProblems(component: KpiComponent, datasets: Datasets): string[] {
  const { id } = component;
  const source = sparklineSource(component);
  const own = Object.hasOwn(datasets, component.dataset) ? datasets[component.dataset] : undefined;
  if (source === undefined || own === undefined) {
    return [];
  }
  if (source.split) {
    const problem = unbucketable(component.dataset, own);
    return problem === undefined ? [] : [`${id} has sparkline: true, but ${problem}`];
  }
  const name = source.dataset;
  const named = Object.hasOwn(datasets, name) ? datasets[name] : undefined;
  if (named === undefined) {
    return [`${id}'s sparkline reads dataset ${name}, which the app doesn't declare.`];
  }
  return isDerived(named) ? [] : namedProblems(component, { name, dataset: named, own });
}

interface Named {
  readonly name: string;
  readonly dataset: CubeDataset;
  /** The KPI's own dataset, whose dates the sparkline's must follow. */
  readonly own: Dataset;
}

/** A sparkline dataset from Cube has the KPI's field, a date bucket, and the KPI's date input. */
function namedProblems(component: KpiComponent, { name, dataset, own }: Named): string[] {
  const { id, field } = component;
  const fields = [...(dataset.measures ?? []), ...(dataset.dimensions ?? [])];
  const problems: string[] = [];
  if (!fields.includes(field)) {
    problems.push(`${id}'s sparkline dataset ${name} doesn't have ${field}.`);
  }
  if (dataset.timeDimension?.granularity === undefined) {
    problems.push(
      `${id}'s sparkline dataset ${name} needs a timeDimension with a granularity, such as day.`,
    );
  }
  return [...problems, ...dateRangeProblems(component, { name, dataset, own })];
}

/** A sparkline dataset reads the KPI's own date range, so the line covers the number's dates. */
function dateRangeProblems(component: KpiComponent, { name, dataset, own }: Named): string[] {
  const ownRange = isDerived(own) ? undefined : own.timeDimension?.dateRange;
  if (ownRange === undefined || Value.Equal(dataset.timeDimension?.dateRange, ownRange)) {
    return [];
  }
  const shown = typeof ownRange === "string" ? ownRange : JSON.stringify(ownRange);
  return [
    `${component.id}'s sparkline dataset ${name} needs dateRange ${shown}, as dataset ${component.dataset} has, so the line covers the number's dates.`,
  ];
}
