// The date filter's rules and its form: every field the rules use, so switching rules keeps what
// still fits, and nothing reaches the page until Apply (concept/datasets.md#dates).
import {
  DateRangeValue,
  startOf,
  type Compare,
  type Unit,
  type Weekday,
} from "@dipper/core/browser";
import {
  ArrowLeftFromLineIcon,
  ArrowLeftIcon,
  ArrowRightFromLineIcon,
  ArrowRightIcon,
  CalendarCheckIcon,
  CalendarClockIcon,
  CalendarIcon,
  CalendarOffIcon,
  CalendarRangeIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  EqualIcon,
  EqualNotIcon,
  FastForwardIcon,
  HistoryIcon,
  TimerOffIcon,
  type LucideIcon,
} from "lucide-react";
import { Value } from "typebox/value";

export type Operator = DateRangeValue["operator"];

/** Which fields a rule needs. */
export type Kind = "counted" | "current" | "periods" | "dated" | "between" | "missing";

export const KINDS: Readonly<Record<Operator, Kind>> = {
  in_last: "counted",
  not_in_last: "counted",
  in_next: "counted",
  in_current: "current",
  not_in_current: "current",
  is: "periods",
  is_not: "periods",
  on: "dated",
  before: "dated",
  on_or_before: "dated",
  after: "dated",
  on_or_after: "dated",
  between: "between",
  is_null: "missing",
  is_not_null: "missing",
};

export const RULE_LABELS: Readonly<Record<Operator, string>> = {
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

/** Before "All dates", which clears the filter. */
export const ALL_DATES_ICON: LucideIcon = CalendarIcon;

export const RULE_ICONS: Readonly<Record<Operator, LucideIcon>> = {
  in_last: HistoryIcon,
  not_in_last: TimerOffIcon,
  in_next: FastForwardIcon,
  in_current: CalendarClockIcon,
  not_in_current: CalendarOffIcon,
  is: EqualIcon,
  is_not: EqualNotIcon,
  on: CalendarCheckIcon,
  before: ArrowLeftIcon,
  on_or_before: ArrowLeftFromLineIcon,
  after: ArrowRightIcon,
  on_or_after: ArrowRightFromLineIcon,
  between: CalendarRangeIcon,
  is_null: CircleDashedIcon,
  is_not_null: CircleCheckIcon,
};

/** The menu's five groups, from Quilt's date filter. */
export const RULE_GROUPS: readonly { readonly title: string; readonly rules: Operator[] }[] = [
  {
    title: "Relative to today",
    rules: ["in_last", "not_in_last", "in_next", "in_current", "not_in_current"],
  },
  { title: "Specific periods", rules: ["is", "is_not"] },
  { title: "Specific date", rules: ["on", "before", "on_or_before", "after", "on_or_after"] },
  { title: "Date range", rules: ["between"] },
  { title: "Missing dates", rules: ["is_null", "is_not_null"] },
];

export const COMPARES: readonly { readonly value: Compare; readonly label: string }[] = [
  { value: "previous_period", label: "Previous period" },
  { value: "same_period_last_year", label: "Same period last year" },
  { value: "same_weekdays_last_year", label: "Same weekdays last year" },
];

export interface DateRangeForm {
  /** The chosen rule, or null for all dates. */
  readonly operator: Operator | null;
  /** The count as typed, so the line can say when it isn't a whole number. */
  readonly count: string;
  readonly unit: Unit;
  readonly completed: boolean;
  /** Keeps today in a compared range. A range with no comparison reaches today without it. */
  readonly includeToday: boolean;
  readonly values: readonly string[];
  readonly date: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly compare: Compare | null;
}

const BLANK: DateRangeForm = {
  operator: null,
  count: "4",
  unit: "week",
  completed: false,
  includeToday: false,
  values: [],
  date: null,
  start: null,
  end: null,
  compare: null,
};

/** The form a value opens with. */
export function formOf(value: DateRangeValue | null): DateRangeForm {
  if (value === null) {
    return BLANK;
  }
  const count = "count" in value ? String(value.count) : BLANK.count;
  return { ...BLANK, ...value, count, compare: value.compare ?? null };
}

/** The form as a value, null for all dates, or what it still needs. */
export type Rule =
  | { readonly ok: true; readonly value: DateRangeValue | null }
  | { readonly ok: false; readonly missing: string };

export function ruleOf(form: DateRangeForm): Rule {
  if (form.operator === null) {
    return { ok: true, value: null };
  }
  const fields = FIELDS[KINDS[form.operator]](form);
  if (typeof fields === "string") {
    return { ok: false, missing: fields };
  }
  const compare = form.compare === null ? {} : comparisonOf(form.compare, form.includeToday);
  const value: unknown = { operator: form.operator, ...fields, ...compare };
  // Every field but the typed count comes from a list or a calendar, so only the count can fail.
  return Value.Check(DateRangeValue, value)
    ? { ok: true, value }
    : { ok: false, missing: "Enter a whole number from 1 to 1,000." };
}

const comparisonOf = (compare: Compare, includeToday: boolean): object =>
  includeToday ? { compare, includeToday } : { compare };

/** Whether an "in the last" rule's dates end today: a comparison stops at yesterday by default. */
export function endsToday({ completed, compare, includeToday }: DateRangeForm): boolean {
  return !completed && (compare === null || includeToday);
}

/** The form ending today, or with the last completed period. */
export function withToday(form: DateRangeForm, today: boolean): DateRangeForm {
  return { ...form, completed: !today, includeToday: today };
}

/** The form with another comparison. A rule that shows it includes today keeps today. */
export function withCompare(form: DateRangeForm, compare: Compare | null): DateRangeForm {
  const includeToday =
    form.operator === "in_last" && form.compare === null ? endsToday(form) : form.includeToday;
  return { ...form, compare, includeToday };
}

/** The fields each kind of rule takes from the form, or what it still needs. */
const FIELDS: Readonly<Record<Kind, (form: DateRangeForm) => object | string>> = {
  counted: ({ count, unit, completed }) => ({
    count: Number(count),
    unit,
    ...(completed ? { completed } : {}),
  }),
  current: ({ unit }) => ({ unit }),
  periods: ({ unit, values }) =>
    values.length === 0 ? `Choose at least one ${unit}.` : { unit, values },
  dated: ({ date }) => (date === null ? "Choose a date." : { date }),
  between: ({ start, end }) => {
    if (start === null) {
      return "Choose a start date.";
    }
    return end === null ? "Choose an end date." : { start, end };
  },
  missing: () => ({}),
};

/** The form with another unit, each period moved to the first day of its new unit, once each. */
export function withUnit(form: DateRangeForm, unit: Unit, weekStart: Weekday): DateRangeForm {
  const values = [...new Set(form.values.map((day) => startOf(day, unit, weekStart)))];
  return { ...form, unit, values };
}

/** The periods with `day` added in order, or removed if it was there. */
export function toggled(values: readonly string[], day: string): string[] {
  return values.includes(day) ? values.filter((v) => v !== day) : [...values, day].toSorted();
}

/** The first days of the periods a grid shows: a year's months or quarters, or a decade's years. */
export function gridCells(year: number, unit: "month" | "quarter" | "year"): string[] {
  const decade = Math.floor(year / 10) * 10;
  const pad = (n: number): string => String(n).padStart(2, "0");
  switch (unit) {
    case "month":
      return Array.from({ length: 12 }, (_, i) => `${String(year)}-${pad(i + 1)}-01`);
    case "quarter":
      return Array.from({ length: 4 }, (_, i) => `${String(year)}-${pad(i * 3 + 1)}-01`);
    case "year":
      return Array.from({ length: 10 }, (_, i) => `${String(decade + i)}-01-01`);
  }
}

/** A calendar's local date as YYYY-MM-DD. */
export function dayOf(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** YYYY-MM-DD as the calendar's local date. */
export function localDateOf(day: string): Date {
  return new Date(`${day}T00:00`);
}
