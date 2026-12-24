// The query an alert starts from when a person clicks "Alert me" on a component
// (concept/alerts.md#from-a-component): the component's dataset with the page's input values
// copied in, as one number for the period. Relative dates stay relative.
import { inputValues, type InputValue } from "../apps/inputs.ts";
import { cubeQuery, isDates, type ResolvedValue } from "../apps/query.ts";
import { findDataset } from "../apps/run-find.ts";
import {
  filterLeaves,
  isDateInputRef,
  isDerived,
  parseFixedDateRange,
  parseRef,
  type App,
  type CubeDataset,
} from "@dipper/contracts";
import type { Weekday } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import type { AlertQuery } from "./schema.ts";

/** The dataset, when an alert can start from it. Throws a CommandError otherwise. */
function checkable(app: App, name: string): CubeDataset {
  const dataset = findDataset(app, name);
  if (isDerived(dataset)) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} is worked out with SQL from other datasets, and an alert can't start from one yet. Ask Dipper in the chat for an alert on what it shows.`,
    );
  }
  if ((dataset.measures ?? []).length === 0) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} has no measure for an alert to check.`,
    );
  }
  return dataset;
}

/**
 * Refuses a dataset with a filter on the first or last day of a date input that has dates. An
 * alert keeps moving dates only as its query's `dates`, so the filter would be lost.
 */
function refuseDateBounds(
  name: string,
  { filters }: CubeDataset,
  values: Readonly<Record<string, InputValue>>,
): void {
  const bound = filterLeaves(filters)
    .flatMap((filter) => filter.values ?? [])
    .find((value) => {
      const ref = parseRef(value);
      return ref?.bound !== undefined && isDates(values[ref.name]);
    });
  if (bound !== undefined) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} limits its dates with a filter on ${String(bound)}, and an alert can't start from one yet. Ask Dipper in the chat for an alert on what it shows.`,
    );
  }
}

/** The dataset's measures, segments, and filters alone, so its query returns one row. */
function ungrouped({ measures, segments, filters, segmentInputs }: CubeDataset): CubeDataset {
  return {
    ...(measures === undefined ? {} : { measures }),
    ...(segmentInputs === undefined ? {} : { segmentInputs }),
    ...(segments === undefined ? {} : { segments }),
    ...(filters === undefined ? {} : { filters }),
  };
}

function dateRangeOf(
  time: CubeDataset["timeDimension"],
  values: Readonly<Record<string, InputValue>>,
): InputValue | null {
  const dateRange = time?.dateRange;
  if (dateRange === undefined) {
    return null;
  }
  return isDateInputRef(dateRange)
    ? (values[dateRange.slice(1)] ?? null)
    : (parseFixedDateRange(dateRange) ?? null);
}

/**
 * The dataset's measures, filtered as on the page, without its grouping, so the query returns
 * one row. Throws a CommandError for a dataset an alert can't start from.
 */
export function alertQueryOf(
  app: App,
  name: string,
  inputs: Readonly<Record<string, unknown>>,
  weekStart: Weekday,
): AlertQuery {
  const dataset = checkable(app, name);
  const values = inputValues(app, inputs, weekStart);
  refuseDateBounds(name, dataset, values);
  const query = cubeQuery(ungrouped(dataset), withoutDates(values), weekStart);
  const time = dataset.timeDimension;
  const range = dateRangeOf(time, values);
  if (time === undefined || !isDates(range)) {
    return query;
  }
  // An alert checks one period, so the comparison the page shows is left behind.
  const { compare: _compare, ...moving } = range;
  return { ...query, dates: { dimension: time.dimension, range: moving } };
}

// Keep date expressions for the scheduler to resolve at each run.
function withoutDates(values: Readonly<Record<string, InputValue>>): Record<string, ResolvedValue> {
  const copied: Record<string, ResolvedValue> = {};
  for (const [input, value] of Object.entries(values)) {
    copied[input] = isDates(value) ? null : value;
  }
  return copied;
}
