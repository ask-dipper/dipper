import {
  DateRangeValue,
  inputsRead,
  filterLeaves,
  parseRef,
  type App,
  type DatasetResult,
  isDerived,
} from "@dipper/core/browser";
import { Value } from "typebox/value";
import type { Inputs } from "../../api.ts";
import type { BarSelection } from "@dipper/agent/browser";
type Dataset = NonNullable<App["datasets"]>[string];

/** Dataset results do not report concrete dates for filter values from date input bounds. */
export function chartCanSelect(cube: Dataset): boolean {
  return (
    isDerived(cube) ||
    !filterLeaves(cube.filters).some(
      ({ values }) => values?.some((value) => parseRef(value)?.bound !== undefined) === true,
    )
  );
}

function movingRange(app: App, inputs: Inputs, name: string) {
  const value = Object.hasOwn(inputs, name) ? inputs[name] : app.inputs?.[name]?.default;
  return Value.Check(DateRangeValue, value) && "unit" in value && !("values" in value)
    ? value
    : undefined;
}

function fixedRange(dates: DatasetResult["current"]["dates"]) {
  const period = dates?.periods[0];
  if (
    dates?.match !== "in" ||
    dates.periods.length !== 1 ||
    typeof period?.first !== "string" ||
    typeof period.last !== "string"
  ) {
    return undefined;
  }
  return { operator: "between", start: period.first, end: period.last };
}

/** The comparison to keep on the fixed dates, with today in it if the filter includes today. */
function comparisonOf({ compare, includeToday }: DateRangeValue) {
  return compare === undefined
    ? {}
    : { compare, ...(includeToday === undefined ? {} : { includeToday }) };
}

// A derived result reports just one upstream period. Never guess which relative
// range it belongs to, or resolve a moving window again when the question is sent.
export function derivedInputs(
  app: App,
  dataset: string,
  inputs: Inputs,
  result: DatasetResult,
): Inputs | undefined {
  const ranges = inputsRead(app.datasets ?? {}, dataset).filter(
    (name) => app.inputs?.[name]?.type === "date_range",
  );
  for (const name of ranges) {
    const value = movingRange(app, inputs, name);
    if (value === undefined) {
      continue;
    }
    const fixed = fixedRange(result.current.dates);
    if (ranges.length !== 1 || fixed === undefined) {
      return undefined;
    }
    return {
      ...inputs,
      [name]: { ...fixed, ...comparisonOf(value) },
    };
  }
  return inputs;
}

/** Which of a dataset's two periods a selection reads, or the date member that sets it. */
export function periodFields(
  cube: Dataset,
  previous: boolean,
): Pick<BarSelection, "derivedPeriod" | "dateMember"> {
  if (isDerived(cube)) {
    return { derivedPeriod: previous ? "comparison" : "current" };
  }
  const dateMember = cube.timeDimension?.dimension;
  return dateMember === undefined ? {} : { dateMember };
}
