// The days Home's number tiles cover (concept/interface.md#home): the last 7 completed days, or
// the weeks or months a person chose, with or without the current one so far. Either way the
// tiles compare them with the same length of time before, and an unfinished week or month with
// the same part of the earlier one, never with a whole one.
import { addDays, startOf, addUnits, type Weekday } from "../dates/calendar.ts";
import { resolveComparison } from "../dates/compare.ts";
import type { DateRangeValue } from "../dates/expression.ts";
import { periodOf } from "@dipper/contracts";
import type { HomeMetrics, HomeRange } from "../model/metric-result.ts";

const COMPARE = "previous_period";

/** What every tile covers until a person chooses: the last 7 completed days, against the 7 before. */
const DEFAULT = {
  operator: "in_last",
  count: 7,
  unit: "day",
  completed: true,
  compare: COMPARE,
} satisfies DateRangeValue;

/** How many completed days Home covers until a person chooses. */
export const DEFAULT_HOME_DAYS = DEFAULT.count;

/** The day Home is read on, as the client's calendar has it. */
export interface HomeDay {
  readonly today: string;
  readonly weekStart: Weekday;
}

/**
 * The person's range as a date filter. With the current week or month it lists each one, so the
 * comparison steps back by that many and stops at the same point in the earlier one. On the first
 * day of a week or month there is nothing of it yet, so only the completed ones are left.
 */
export function homeDates(
  range: HomeRange | undefined,
  { today, weekStart }: HomeDay,
): DateRangeValue {
  if (range === undefined) {
    return DEFAULT;
  }
  const { unit, count } = range;
  const start = startOf(today, unit, weekStart);
  if (!range.current || start === today) {
    return { operator: "in_last", count, unit, completed: true, compare: COMPARE };
  }
  const values = Array.from({ length: count + 1 }, (_each, back) => addUnits(start, -back, unit));
  return { operator: "is", unit, values: values.toReversed(), compare: COMPARE };
}

type Days = Pick<HomeMetrics, "period" | "inProgress">;

/** The days the tiles cover and are compared with, and the part of them that is still in progress. */
export function homePeriods(range: HomeRange | undefined, day: HomeDay): Days {
  const resolved = resolveComparison(homeDates(range, day), COMPARE, day.today, day.weekStart);
  if (!resolved.ok) {
    throw new Error(`Home's days can't be compared: ${resolved.reason}`);
  }
  const { current, comparison } = resolved;
  const period = { current: periodOf(current), previous: periodOf(comparison) };
  if (range === undefined) {
    return { period };
  }
  // The range ends where a week or month starts unless it holds part of the current one.
  const start = startOf(current.end, range.unit, day.weekStart);
  if (start === current.end) {
    return { period };
  }
  const days = { first: start, last: addDays(current.end, -1) };
  const compared = {
    first: startOf(period.previous.last, range.unit, day.weekStart),
    last: period.previous.last,
  };
  return { period, inProgress: { unit: range.unit, days, compared } };
}
