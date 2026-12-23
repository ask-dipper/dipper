// Fixed date ranges allowed directly on CubeDataset.timeDimension.dateRange when an app has no
// date_range input picker. Browser-safe: no Node built-ins.
import Type, { type Static } from "typebox";
import { Day, type Weekday } from "./calendar.ts";
import { DateRangeValue, dateRangeProblems } from "./expression.ts";

const UNIT_WORDS = ["day", "week", "month", "quarter", "year"] as const;

const THIS_PHRASE = /^this (day|week|month|quarter|year)$/;
const SINGLE_PHRASE = /^(last|next) (day|week|month|quarter|year)$/;
const COUNTED_PHRASE = /^(last|next) (\d+) (completed )?(day|week|month|quarter|year)s?$/;

const FIXED_RANGE_HELP =
  "Use a $input reference, a phrase like 'last 12 months', 'last 4 completed weeks', 'this month', 'last month', 'today', or 'yesterday', a DateRangeValue object, or ['YYYY-MM-DD', 'YYYY-MM-DD'].";

/** A Cube dataset's dateRange: a $input ref, a structured DateRangeValue, a phrase, or [start, end]. */
export const DatasetDateRange = Type.Union([
  Type.String({
    pattern: "^\\$[a-z][a-z0-9_]*$",
    description: "A date_range input, such as $dates.",
  }),
  DateRangeValue,
  Type.String({
    minLength: 1,
    maxLength: 80,
    description:
      "A fixed relative date phrase such as 'last 12 months', 'last 30 days', 'last 4 completed weeks', 'this month', 'last month', 'today', or 'yesterday'.",
  }),
  Type.Tuple([Day, Day], {
    description: "Fixed inclusive [start, end] dates in YYYY-MM-DD.",
  }),
]);
export type DatasetDateRange = Static<typeof DatasetDateRange>;

/** True when a dataset's dateRange references an app input such as "$dates". */
export function isDateInputRef(value: DatasetDateRange): value is string {
  return typeof value === "string" && value.startsWith("$");
}

const unitOf = (word: string | undefined) => UNIT_WORDS.find((unit) => unit === word);

function parseCountedPhrase(match: RegExpExecArray): DateRangeValue | undefined {
  const [, direction, digits = "", completed, word] = match;
  const count = Number.parseInt(digits, 10);
  const unit = unitOf(word);
  if (unit === undefined || count < 1 || count > 1000) {
    return undefined;
  }
  return {
    operator: direction === "last" ? "in_last" : "in_next",
    count,
    unit,
    ...(completed === undefined ? {} : { completed: true }),
  };
}

function parsePhrase(raw: string): DateRangeValue | undefined {
  // Every phrase but "this week" is a counted one: "last week" is "last 1 completed week".
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^today$/, "this day")
    .replace(/^yesterday$/, "last day")
    .replace(SINGLE_PHRASE, "$1 1 completed $2");
  const current = unitOf(THIS_PHRASE.exec(text)?.[1]);
  if (current !== undefined) {
    return { operator: "in_current", unit: current };
  }
  const counted = COUNTED_PHRASE.exec(text);
  return counted === null ? undefined : parseCountedPhrase(counted);
}

/** Parses a fixed DatasetDateRange (non-$input) into a normalized DateRangeValue. */
export function parseFixedDateRange(value: DatasetDateRange): DateRangeValue | undefined {
  if (Array.isArray(value)) {
    return { operator: "between", start: value[0], end: value[1] };
  }
  if (typeof value === "object") {
    return value;
  }
  if (value.startsWith("$")) {
    return undefined;
  }
  return parsePhrase(value);
}

/** Validation problems for a non-$input dataset dateRange. */
export function fixedDateRangeProblems(value: DatasetDateRange, weekStart: Weekday): string[] {
  const parsed = parseFixedDateRange(value);
  if (parsed === undefined) {
    return [`${JSON.stringify(value)} is not a valid fixed date range. ${FIXED_RANGE_HELP}`];
  }
  return dateRangeProblems(parsed, weekStart);
}
