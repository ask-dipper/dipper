// The dates dataset.run reports, as labels such as "Sep 21 – Nov 15, 2026".
import type { DatasetResult } from "@dipper/core/browser";
import { formatDay, spanWords } from "./format.ts";

type Dates = NonNullable<DatasetResult["current"]["dates"]>;
type Period = Dates["periods"][number];

export function periodLabel(period: Period): string {
  const { first, last } = period;
  if (first === null && last === null) {
    return "All dates";
  }
  if (first === null) {
    return `Through ${formatDay(last ?? "")}`;
  }
  if (last === null) {
    return `From ${formatDay(first)}`;
  }
  return spanWords({ from: first, to: last });
}

export function datesLabel(dates: Dates | null): string {
  if (dates === null) {
    return "All dates";
  }
  const periods = dates.periods.map(periodLabel).join(", ");
  switch (dates.match) {
    case "in":
      return periods;
    case "not_in":
      return `Outside ${periods}`;
    case "null":
      return "No date";
    case "not_null":
      return "Any date";
  }
}
