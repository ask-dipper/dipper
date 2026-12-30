// A date_range input's value: a date filter with Lightdash's choices, written as an object, plus
// the period the viewer compares it with (concept/datasets.md#dates).
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { Day, startOf, Unit, type Weekday } from "./calendar.ts";

export const Compare = Type.Enum(
  ["previous_period", "same_period_last_year", "same_weekdays_last_year"],
  {
    description: "The period to compare with. Leave it out for no comparison.",
  },
);
export type Compare = Static<typeof Compare>;

const comparison = {
  compare: Type.Optional(Compare),
  includeToday: Type.Optional(
    Type.Boolean({
      description:
        "Keep today in a compared range that reaches it, though today's data is partial. Without it, both sides of a comparison stop at yesterday. A range with no comparison already includes today.",
    }),
  ),
};
const Count = Type.Integer({ minimum: 1, maximum: 1000 });

export const DateRangeValue = Type.Union(
  [
    Type.Object(
      {
        operator: Type.Enum(["in_last", "not_in_last", "in_next"]),
        count: Count,
        unit: Unit,
        completed: Type.Optional(
          Type.Boolean({ description: "Whole periods only, leaving out the current one." }),
        ),
        ...comparison,
      },
      strict,
    ),
    Type.Object(
      { operator: Type.Enum(["in_current", "not_in_current"]), unit: Unit, ...comparison },
      strict,
    ),
    Type.Object(
      {
        operator: Type.Enum(["is", "is_not"]),
        unit: Unit,
        values: Type.Array(Day, {
          minItems: 1,
          maxItems: 1000,
          description: "The first day of each period.",
        }),
        ...comparison,
      },
      strict,
    ),
    Type.Object(
      {
        operator: Type.Enum(["on", "before", "on_or_before", "after", "on_or_after"]),
        date: Day,
        ...comparison,
      },
      strict,
    ),
    Type.Object({ operator: Type.Literal("between"), start: Day, end: Day, ...comparison }, strict),
    Type.Object({ operator: Type.Enum(["is_null", "is_not_null"]), ...comparison }, strict),
  ],
  {
    // A value of another shape is answered with these (core's schema/union-errors.ts).
    examples: [
      { operator: "in_last", count: 30, unit: "day" },
      { operator: "between", start: "2026-11-01", end: "2026-11-30" },
    ],
  },
);
export type DateRangeValue = Static<typeof DateRangeValue>;

/** What the schema can't check: period starts follow the client's week start, and order. */
export function dateRangeProblems(value: DateRangeValue, weekStart: Weekday): string[] {
  if (value.operator === "between" && value.start > value.end) {
    return [`between starts on ${value.start}, after its end on ${value.end}.`];
  }
  if (value.operator !== "is" && value.operator !== "is_not") {
    return [];
  }
  const { unit, values } = value;
  const problems = values
    .filter((day) => startOf(day, unit, weekStart) !== day)
    .map((day) => `${day} isn't the first day of a ${unit}.`);
  if (new Set(values).size !== values.length) {
    problems.push(`${value.operator} lists a period more than once.`);
  }
  return problems;
}
