// Dates in words: a span of days, and a date filter's rule, the same on a page, in an approval, and
// in the chat.
import { formatDay } from "../apps/format.ts";
import type { Unit } from "./calendar.ts";
import type { Compare, DateRangeValue } from "./expression.ts";
import type { Period } from "./resolve.ts";

/** Midnight UTC, only to write the day in words with a formatter set to UTC. */
const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);

const MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** A span of days, both YYYY-MM-DD. */
interface Span {
  readonly from: string;
  readonly to: string;
}

/** A span as "Mar 3 – 9, 2024", "Mar 3 – Apr 2, 2024", or "Jan 1, 2023 – Jul 21, 2026". */
export function spanWords({ from, to }: Span): string {
  if (from === to) {
    return formatDay(from);
  }
  if (from.slice(0, 4) !== to.slice(0, 4)) {
    return `${formatDay(from)} – ${formatDay(to)}`;
  }
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const end = sameMonth ? String(Number(to.slice(8, 10))) : MONTH_DAY.format(dateOf(to));
  return `${MONTH_DAY.format(dateOf(from))} – ${end}, ${to.slice(0, 4)}`;
}

/** A period's days, such as "Sep 21 – Nov 15, 2026", or with an open end "From Nov 2, 2026". */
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

export const RULE_LABELS: Readonly<Record<DateRangeValue["operator"], string>> = {
  in_last: "In the last",
  not_in_last: "Not in the last",
  in_next: "In the next",
  in_current: "In the current (so far)",
  not_in_current: "Not in the current",
  is: "Is",
  is_not: "Is not",
  on: "On",
  before: "Before",
  on_or_before: "On or before",
  after: "After",
  on_or_after: "On or after",
  between: "Between",
  is_null: "Is empty",
  is_not_null: "Is not empty",
};

export const COMPARES: readonly { readonly value: Compare; readonly label: string }[] = [
  { value: "previous_period", label: "Previous period" },
  { value: "same_period_last_year", label: "Same period last year" },
  { value: "same_weekdays_last_year", label: "Same weekdays last year" },
];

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
        ? `${values.length.toLocaleString("en-US")} ${unit}s`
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
      return MONTH.format(dateOf(day));
    case "quarter":
      return `Q${String(Math.floor(dateOf(day).getUTCMonth() / 3) + 1)}`;
    case "year":
      return day.slice(0, 4);
  }
}
