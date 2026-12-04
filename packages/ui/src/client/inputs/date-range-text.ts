// The date filter in words: the pill's name for a rule, and the exact dates it covers, which the
// open form shows, with the same days dataset.run uses.
import {
  inputDates,
  periodOf,
  type DateRangeValue,
  type Unit,
  type Weekday,
} from "@dipper/core/browser";
import { counted, formatDay, utcDateOf } from "../data/format.ts";
import { datesLabel, periodLabel } from "../data/periods.ts";
import { RULE_LABELS } from "./date-range.ts";

/** The exact dates, cut at yesterday while compared, as datasets show them. */
export function datesText(value: DateRangeValue | null, today: string, weekStart: Weekday): string {
  if (value === null) {
    return datesLabel(null);
  }
  const dates = inputDates(value, today, weekStart);
  const periods = "spans" in dates ? dates.spans.map(periodOf) : [];
  return datesLabel({ match: dates.match, periods });
}

/** The rule's name, such as "Last 8 completed weeks" or "Month to date". */
export function ruleText(value: DateRangeValue | null): string {
  return value === null ? "All dates" : ruleName(value);
}

function ruleName(value: DateRangeValue): string {
  if ("count" in value) {
    const { count, unit } = value;
    const units = `${String(count)} ${value.completed === true ? "completed " : ""}${plural(count, unit)}`;
    return {
      in_last: `Last ${units}`,
      not_in_last: `Not the last ${units}`,
      in_next: `Next ${units}`,
    }[value.operator];
  }
  if ("values" in value) {
    const { unit, values } = value;
    const names =
      values.length > 2
        ? counted(values.length, unit)
        : values.map((day) => periodName(day, unit)).join(", ");
    return value.operator === "is" ? names : `Not ${names}`;
  }
  if ("date" in value) {
    return `${RULE_LABELS[value.operator]} ${formatDay(value.date)}`;
  }
  return "start" in value
    ? periodLabel({ first: value.start, last: value.end })
    : "unit" in value
      ? currentName(value.operator, value.unit)
      : RULE_LABELS[value.operator];
}

function currentName(operator: "in_current" | "not_in_current", unit: Unit): string {
  const name = unit === "day" ? "today" : `${unit} to date`;
  return operator === "in_current"
    ? `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`
    : `Not ${name}`;
}

const plural = (count: number, unit: Unit): string => (count === 1 ? unit : `${unit}s`);

const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

/** A chosen period's name, such as "Week of Nov 2, 2026", "Nov 2026", or "Q4 2026". */
export function periodName(day: string, unit: Unit): string {
  switch (unit) {
    case "day":
      return formatDay(day);
    case "week":
      return `Week of ${formatDay(day)}`;
    case "month":
    case "quarter":
      return `${cellLabel(day, unit)} ${day.slice(0, 4)}`;
    case "year":
      return cellLabel(day, unit);
  }
}

/** A grid cell's name within its year or decade: "Nov", "Q4", or "2026". */
export function cellLabel(day: string, unit: "month" | "quarter" | "year"): string {
  switch (unit) {
    case "month":
      return MONTH.format(utcDateOf(day));
    case "quarter":
      return `Q${String(Math.floor(utcDateOf(day).getUTCMonth() / 3) + 1)}`;
    case "year":
      return day.slice(0, 4);
  }
}
