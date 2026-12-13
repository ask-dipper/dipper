// A page fetches events for all its time charts together. Each chart uses the same date
// bounds to place markers on its own buckets (concept/business-context.md#what-uses-them).
import type { DatasetResult } from "@dipper/core/browser";
import type { EventRange } from "../api.ts";

type Dates = DatasetResult["current"]["dates"];
type Period = NonNullable<Dates>["periods"][number];

/** An open end stays open when another period is included. Days are YYYY-MM-DD. */
function includePeriod(span: Period, period: Period): Period {
  let { first, last } = span;
  if (period.first === null || (first !== null && period.first < first)) {
    first = period.first;
  }
  if (period.last === null || (last !== null && period.last > last)) {
    last = period.last;
  }
  return { first, last };
}

/** No periods means no request. A chart without an inclusive filter needs all dates. */
export function eventRange(filters: readonly Dates[]): EventRange | undefined {
  const periods = filters.flatMap((dates) =>
    dates?.match === "in" ? dates.periods : [{ first: null, last: null }],
  );
  if (periods.length === 0) {
    return undefined;
  }
  const { first, last } = periods.reduce(includePeriod);
  return {
    ...(first === null ? {} : { from: first }),
    ...(last === null ? {} : { to: last }),
  };
}
