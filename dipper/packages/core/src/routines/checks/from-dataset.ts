// The query a check starts from when a person clicks "Alert me" on a component
// (concept/alerts.md#from-a-component): the component's dataset with the page's input values
// copied in, as one number for the period. Relative dates stay relative.
import { inputValues, type InputValue } from "../../apps/inputs.ts";
import { cubeQuery, type ResolvedValue } from "../../apps/query.ts";
import { findDataset } from "../../apps/run-find.ts";
import {
  isDateInputRef,
  isDerived,
  parseFixedDateRange,
  type App,
  type CubeDataset,
} from "@dipper/contracts";
import type { Weekday } from "../../dates/calendar.ts";
import { CommandError } from "../../errors.ts";
import type { CheckQuery } from "./schema.ts";

/** The dataset, when a check can start from it. Throws a CommandError otherwise. */
function checkable(app: App, name: string): CubeDataset {
  const dataset = findDataset(app, name);
  if (isDerived(dataset)) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} is worked out from other datasets, and an alert can't start from one yet. Ask Dipper in the chat for an alert on what it shows.`,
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
export function checkQueryOf(
  app: App,
  name: string,
  inputs: Readonly<Record<string, unknown>>,
  weekStart: Weekday,
): CheckQuery {
  const dataset = checkable(app, name);
  const values = inputValues(app, inputs, weekStart);
  const query = cubeQuery(ungrouped(dataset), withoutDates(values), weekStart);
  const time = dataset.timeDimension;
  const range = dateRangeOf(time, values);
  if (
    time === undefined ||
    range === null ||
    typeof range !== "object" ||
    Array.isArray(range) ||
    "op" in range
  ) {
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
    copied[input] =
      typeof value === "object" && !Array.isArray(value) && value !== null && !("op" in value)
        ? null
        : value;
  }
  return copied;
}
