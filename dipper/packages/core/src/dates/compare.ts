// The period a date filter is compared with (concept/datasets.md#dates).
import { addDays, addUnits, daysBetween, startOf, type Unit, type Weekday } from "./calendar.ts";
import type { Compare, DateRangeValue } from "./expression.ts";
import { periodOf, resolveDates, type Bounded, type Dates, type Resolved } from "@dipper/contracts";

/** Both sides of a comparison, or why there is none. */
export type Comparison =
  | { readonly ok: true; readonly current: Bounded; readonly comparison: Bounded }
  | { readonly ok: false; readonly reason: string };

/** How far a calendar selection moves back: its own number of whole units. */
interface Step {
  readonly count: number;
  readonly unit: Unit;
}

interface Base {
  readonly span: Bounded;
  readonly step: Step | null;
}

/**
 * Works out both sides. When the range reaches today, both sides stop at yesterday, since today's
 * data is incomplete, unless the value sets `includeToday`. When that leaves nothing, there is no
 * comparison.
 */
export function resolveComparison(
  value: DateRangeValue,
  compare: Compare,
  today: string,
  weekStart: Weekday,
): Comparison {
  const base = baseOf(value, today, weekStart);
  if (typeof base === "string") {
    return { ok: false, reason: base };
  }
  const includeToday = value.includeToday === true;
  const cut = includeToday ? addDays(today, 1) : today;
  const current = { start: base.span.start, end: earlier(base.span.end, cut) };
  if (current.start >= current.end) {
    return {
      ok: false,
      reason: includeToday
        ? "The range starts after today, so there is nothing to compare yet."
        : "The range has no full day before today, so there is nothing to compare yet.",
    };
  }
  return { ok: true, current, comparison: shift(current, compare, base.step, weekStart) };
}

/** A date input's dates, cut at yesterday while it is compared unless it includes today, so every dataset agrees. */
export function inputDates(value: DateRangeValue, today: string, weekStart: Weekday): Resolved {
  const compared =
    value.compare === undefined
      ? undefined
      : resolveComparison(value, value.compare, today, weekStart);
  return compared?.ok === true
    ? { match: "in", spans: [compared.current] }
    : resolveDates(value, today, weekStart);
}

/** The dates as a result names them. */
export function describeDates(dates: Resolved): Dates {
  return { match: dates.match, periods: "spans" in dates ? dates.spans.map(periodOf) : [] };
}

/** The selection as one span, with its calendar step, or the reason it can't be compared. */
function baseOf(value: DateRangeValue, today: string, weekStart: Weekday): Base | string {
  const resolved = resolveDates(value, today, weekStart);
  if (!("spans" in resolved)) {
    return "A check for empty dates has no comparison.";
  }
  if (resolved.match === "not_in") {
    return "A range that leaves dates out has no comparison.";
  }
  const [span, ...rest] = resolved.spans;
  if (rest.length > 0) {
    return "Periods with gaps between them have no comparison.";
  }
  if (span === undefined || span.start === null || span.end === null) {
    return "A range with an open end has no comparison.";
  }
  return { span: { start: span.start, end: span.end }, step: stepOf(value) };
}

function stepOf(value: DateRangeValue): Step | null {
  if (value.operator === "in_current") {
    return { count: 1, unit: value.unit };
  }
  if (value.operator === "is") {
    return { count: value.values.length, unit: value.unit };
  }
  if ((value.operator === "in_last" || value.operator === "in_next") && value.completed === true) {
    return { count: value.count, unit: value.unit };
  }
  return null;
}

function shift(current: Bounded, compare: Compare, step: Step | null, weekStart: Weekday): Bounded {
  const { start, end } = current;
  switch (compare) {
    case "same_period_last_year":
      return { start: addUnits(start, -1, "year"), end: yearBefore(end) };
    case "same_weekdays_last_year":
      return { start: addDays(start, -364), end: addDays(end, -364) };
    case "previous_period":
      return step === null
        ? { start: addDays(start, -daysBetween(start, end)), end: start }
        : previousCalendar(current, step, weekStart);
  }
}

/**
 * The end a year before. A range that ends on February 28 of a leap year ends before the 29th,
 * which the year before lacks, so its last day moves instead and February 28 stays in.
 */
function yearBefore(end: string): string {
  const byLastDay = addDays(addUnits(addDays(end, -1), -1, "year"), 1);
  const byEnd = addUnits(end, -1, "year");
  return byEnd < byLastDay ? byLastDay : byEnd;
}

/**
 * A calendar selection moves back by its own length. Whole periods map to whole periods, and a
 * period so far ends at the same point in the period before, never reaching into the selection.
 */
function previousCalendar(current: Bounded, step: Step, weekStart: Weekday): Bounded {
  const start = addUnits(current.start, -step.count, step.unit);
  if (startOf(current.end, step.unit, weekStart) === current.end) {
    return { start, end: addUnits(current.end, -step.count, step.unit) };
  }
  const last = addUnits(addDays(current.end, -1), -step.count, step.unit);
  return { start, end: earlier(addDays(last, 1), current.start) };
}

function earlier(a: string, b: string): string {
  return a < b ? a : b;
}
