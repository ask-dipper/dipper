// Turns a date filter into concrete dates, with today in the client's time zone. Dipper works out
// every date itself, so every surface, export, and comparison uses the same days.
import { addDays, addUnits, startOf, type Weekday } from "./calendar.ts";
import type { DateRangeValue } from "./expression.ts";

/** A span with both ends. */
export interface Bounded {
  readonly start: string;
  readonly end: string;
}

/** Days from `start` up to, not including, `end`. Null is an open end, and only one end is. */
export type Span =
  | Bounded
  | { readonly start: string; readonly end: null }
  | { readonly start: null; readonly end: string };

/** Dates a filter keeps (`in`) or leaves out (`not_in`), or a check for empty dates. */
export type Resolved =
  | { readonly match: "in" | "not_in"; readonly spans: readonly Span[] }
  | { readonly match: "null" | "not_null" };

/** A period as people read it: its first and last day. Null is an open end. */
export interface Period {
  readonly first: string | null;
  readonly last: string | null;
}

interface Today {
  readonly today: string;
  readonly weekStart: Weekday;
}

type Counted = Extract<DateRangeValue, { count: number }>;
type Periods = Extract<DateRangeValue, { values: string[] }>;
type Dated = Extract<DateRangeValue, { date: string }>;

export function resolveDates(value: DateRangeValue, today: string, weekStart: Weekday): Resolved {
  if (value.operator === "is_null" || value.operator === "is_not_null") {
    return { match: value.operator === "is_null" ? "null" : "not_null" };
  }
  return {
    match: value.operator.startsWith("not_") || value.operator === "is_not" ? "not_in" : "in",
    spans: spansOf(value, { today, weekStart }),
  };
}

function spansOf(value: DateRangeValue, now: Today): Span[] {
  if ("count" in value) {
    return [counted(value, now)];
  }
  if ("values" in value) {
    return periods(value);
  }
  if ("date" in value) {
    return [dated(value)];
  }
  if (value.operator === "between") {
    return [{ start: value.start, end: addDays(value.end, 1) }];
  }
  if (value.operator === "in_current" || value.operator === "not_in_current") {
    // The period so far, through today.
    return [{ start: startOf(now.today, value.unit, now.weekStart), end: addDays(now.today, 1) }];
  }
  return [];
}

/** The last periods end today, or with the last whole period when `completed` is set. */
function counted(value: Counted, { today, weekStart }: Today): Bounded {
  const { count, unit } = value;
  const completed = value.completed === true;
  if (value.operator === "in_next") {
    const start = completed
      ? addUnits(startOf(today, unit, weekStart), 1, unit)
      : addDays(today, 1);
    return { start, end: addUnits(start, count, unit) };
  }
  const end = completed ? startOf(today, unit, weekStart) : addDays(today, 1);
  return { start: addUnits(end, -count, unit), end };
}

/** Each listed period, with periods that touch joined into one span. */
function periods(value: Periods): Bounded[] {
  const spans: Bounded[] = [];
  for (const start of value.values.toSorted()) {
    const end = addUnits(start, 1, value.unit);
    const last = spans.at(-1);
    if (last?.end === start) {
      spans[spans.length - 1] = { start: last.start, end };
    } else {
      spans.push({ start, end });
    }
  }
  return spans;
}

function dated({ operator, date }: Dated): Span {
  switch (operator) {
    case "on":
      return { start: date, end: addDays(date, 1) };
    case "before":
      return { start: null, end: date };
    case "on_or_before":
      return { start: null, end: addDays(date, 1) };
    case "after":
      return { start: addDays(date, 1), end: null };
    case "on_or_after":
      return { start: date, end: null };
  }
}

/** A span's first and last day. */
export function periodOf(span: Bounded): { readonly first: string; readonly last: string };
export function periodOf(span: Span): Period;
export function periodOf(span: Span): Period {
  return { first: span.start, last: span.end === null ? null : addDays(span.end, -1) };
}
