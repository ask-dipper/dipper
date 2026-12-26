// The dates dataset.run reports, as labels such as "Sep 21 – Nov 15, 2026".
import { periodLabel, type DatasetResult } from "@dipper/core/browser";

type Dates = NonNullable<DatasetResult["current"]["dates"]>;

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
