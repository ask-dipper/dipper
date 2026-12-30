// The check a person starts when they click "Alert me" on a component (concept/alerts.md#from-a-component):
// its dataset with the page's input values copied in. A Cube dataset becomes one query, as one
// number for the period. One that SQL or a saved function works out is copied with everything it
// reads. Relative dates stay relative either way.
import { isChoice } from "../../apps/filter-rule.ts";
import { inputValues, type InputValue } from "../../apps/inputs.ts";
import { cubeQuery, type ResolvedValue } from "../../apps/query.ts";
import { findDataset } from "../../apps/run-find.ts";
import {
  datasetsRead,
  Input,
  inputsRead,
  isDateInputRef,
  isDerived,
  parseFixedDateRange,
  type App,
  type CubeDataset,
  type Dataset,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Weekday } from "../../dates/calendar.ts";
import { DateRangeValue } from "../../dates/expression.ts";
import { CommandError } from "../../errors.ts";
import type { CheckData, CheckQuery } from "./schema.ts";

type Values = Readonly<Record<string, InputValue>>;
type Copied = CheckData["datasets"][string];

/** The dataset's measures, segments, and filters alone, so its query returns one row. */
function ungrouped({ measures, segments, filters, segmentInputs }: CubeDataset): CubeDataset {
  return {
    ...(measures === undefined ? {} : { measures }),
    ...(segmentInputs === undefined ? {} : { segmentInputs }),
    ...(segments === undefined ? {} : { segments }),
    ...(filters === undefined ? {} : { filters }),
  };
}

function dateRangeOf(time: CubeDataset["timeDimension"], values: Values): InputValue | null {
  const dateRange = time?.dateRange;
  if (dateRange === undefined) {
    return null;
  }
  return isDateInputRef(dateRange)
    ? (values[dateRange.slice(1)] ?? null)
    : (parseFixedDateRange(dateRange) ?? null);
}

/** An alert checks one period, so the comparison the page shows is left behind. */
function onePeriod(range: DateRangeValue): DateRangeValue {
  const { compare: _compare, ...moving } = range;
  return moving;
}

/**
 * The dataset's measures, filtered as on the page, without its grouping, so the query returns
 * one row. Throws a CommandError for a dataset with no measure.
 */
function queryOf(
  name: string,
  dataset: CubeDataset,
  values: Values,
  weekStart: Weekday,
): CheckQuery {
  if ((dataset.measures ?? []).length === 0) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} has no measure for an alert to check.`,
    );
  }
  const query = cubeQuery(ungrouped(dataset), withoutDates(values), weekStart);
  const time = dataset.timeDimension;
  const range = dateRangeOf(time, values);
  return time === undefined || !Value.Check(DateRangeValue, range)
    ? query
    : { ...query, dates: { dimension: time.dimension, range: onePeriod(range) } };
}

// Keep date expressions for the scheduler to resolve at each run.
function withoutDates(values: Values): Record<string, ResolvedValue> {
  const resolved: Record<string, ResolvedValue> = {};
  for (const [input, value] of Object.entries(values)) {
    resolved[input] =
      typeof value === "object" && !Array.isArray(value) && value !== null && !("op" in value)
        ? null
        : value;
  }
  return resolved;
}

/** The dataset as a check keeps it, or undefined for a notebook's own step. */
function copied(dataset: Dataset): Copied | undefined {
  if (dataset.source === "python" || dataset.source === "warehouse") {
    return undefined;
  }
  const { compare: _compare, ...kept } = dataset;
  return kept;
}

/** The input with the page's value as its default, which nobody is there to change. */
function fixedAt(name: string, input: Input, value: InputValue): Input {
  const { rule: _rule, default: _default, locked: _locked, ...kept } = input;
  const start = Value.Check(DateRangeValue, value) ? onePeriod(value) : value;
  const fixed: unknown = {
    ...kept,
    ...(value === null ? {} : isChoice(value) ? { rule: value } : { default: start }),
  };
  if (!Value.Check(Input, fixed)) {
    throw new Error(`Input ${name} can't hold the value the page gave it as its default.`);
  }
  return fixed;
}

/** The derived dataset with everything it reads, in the app's order. */
function dataOf(app: App, name: string, values: Values): CheckData {
  const all = app.datasets ?? {};
  const datasets: CheckData["datasets"] = {};
  for (const each of [...datasetsRead(all, name), name]) {
    const dataset = copied(findDataset(app, each));
    if (dataset === undefined) {
      throw new CommandError(
        "invalid_input",
        `Dataset ${each} is a notebook's own step, and an alert can't start from one. Add what it shows to a dashboard with app.edit first.`,
      );
    }
    datasets[each] = dataset;
  }
  // SQL ignores the case of an input's name.
  const read = new Set(inputsRead(all, name).map((input) => input.toLowerCase()));
  const inputs = Object.fromEntries(
    Object.entries(app.inputs ?? {})
      .filter(([input]) => read.has(input.toLowerCase()))
      .map(([input, declared]) => [input, fixedAt(input, declared, values[input] ?? null)]),
  );
  return { dataset: name, datasets, ...(Object.keys(inputs).length === 0 ? {} : { inputs }) };
}

/** What a check on one of the app's datasets reads. Throws a CommandError when none can. */
export function checkReadsOf(
  app: App,
  name: string,
  inputs: Readonly<Record<string, unknown>>,
  weekStart: Weekday,
): { readonly query: CheckQuery } | { readonly data: CheckData } {
  const dataset = findDataset(app, name);
  const values = inputValues(app, inputs, weekStart);
  return isDerived(dataset)
    ? { data: dataOf(app, name, values) }
    : { query: queryOf(name, dataset, values, weekStart) };
}
