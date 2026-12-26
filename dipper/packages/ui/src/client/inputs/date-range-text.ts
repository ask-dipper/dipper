// The exact dates a date filter covers, which the open form shows, with the same days dataset.run
// uses.
import { describeDates, inputDates, type DateRangeValue, type Weekday } from "@dipper/core/browser";
import { datesLabel } from "../data/periods.ts";

/** The exact dates, cut at yesterday while compared, as datasets show them. */
export function datesText(value: DateRangeValue | null, today: string, weekStart: Weekday): string {
  if (value === null) {
    return datesLabel(null);
  }
  return datesLabel(describeDates(inputDates(value, today, weekStart)));
}
