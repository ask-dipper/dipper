// Fixed date ranges allowed directly on CubeDataset.timeDimension.dateRange when an app has no
// date_range input picker. Browser-safe: no Node built-ins.
import Type, { type Static } from "typebox";
import { Day, type Weekday } from "./calendar.ts";
import { DateRangeValue, dateRangeProblems } from "./expression.ts";

const UNIT_WORDS = ["day", "week", "month", "quarter", "year"] as const;
type DateUnit = (typeof UNIT_WORDS)[number];

const UNIT_BY_WORD: ReadonlyMap<string, DateUnit> = new Map(UNIT_WORDS.map((unit) => [unit, unit]));

const SINGLE_PHRASE = /^(this|last|next) (day|week|month|quarter|year)$/;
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

function parseSinglePhrase(direction: string, unit: DateUnit): DateRangeValue {
  if (direction === "this") {
    return { operator: "in_current", unit };
  }
  return {
    operator: direction === "last" ? "in_last" : "in_next",
    count: 1,
    unit,
    completed: true,
  };
}

function parseCountedPhrase(match: RegExpExecArray): DateRangeValue | undefined {
  const direction = match[1];
  const count = Number.parseInt(match[2] ?? "", 10);
  const completed = match[3] !== undefined;
  const unit = UNIT_BY_WORD.get(match[4] ?? "");
  if (unit === undefined || !Number.isInteger(count) || count < 1 || count > 1000) {
    return undefined;
  }
  return {
    operator: direction === "last" ? "in_last" : "in_next",
    count,
    unit,
    ...(completed ? { completed: true } : {}),
  };
}

function parsePhrase(raw: string): DateRangeValue | undefined {
  const text = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (text === "today") {
    return { operator: "in_current", unit: "day" };
  }
  if (text === "yesterday") {
    return { operator: "in_last", count: 1, unit: "day", completed: true };
  }
  const single = SINGLE_PHRASE.exec(text);
  const singleUnit = single === null ? undefined : UNIT_BY_WORD.get(single[2] ?? "");
  if (single?.[1] !== undefined && singleUnit !== undefined) {
    return parseSinglePhrase(single[1], singleUnit);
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
