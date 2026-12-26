// The dates Home's number tiles cover (concept/interface.md#home): the person's date filter, which
// is an app's (concept/datasets.md#dates), or the last 7 completed days until they choose one.
import type { Weekday } from "../dates/calendar.ts";
import { describeDates, inputDates, resolveComparison } from "../dates/compare.ts";
import { DEFAULT_HOME_RANGE, type HomeMetrics, type HomeRange } from "../model/metric-result.ts";

/** The day Home is read on, as the client's calendar has it. */
export interface HomeDay {
  readonly today: string;
  readonly weekStart: Weekday;
}

/** The saved dates, or the default. Null is a choice too: all dates. */
export function rangeOf(saved: { readonly range?: HomeRange | undefined } | undefined): HomeRange {
  return saved?.range === undefined ? DEFAULT_HOME_RANGE : saved.range;
}

/** The days the tiles cover and are compared with. Some filters, such as all dates, compare with none. */
export function homePeriod(range: HomeRange, { today, weekStart }: HomeDay): HomeMetrics["period"] {
  if (range === null) {
    return { current: null, previous: null };
  }
  const compared =
    range.compare === undefined
      ? undefined
      : resolveComparison(range, range.compare, today, weekStart);
  return {
    current: describeDates(inputDates(range, today, weekStart)),
    previous:
      compared?.ok === true ? describeDates({ match: "in", spans: [compared.comparison] }) : null,
  };
}
