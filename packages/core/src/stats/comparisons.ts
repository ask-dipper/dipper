// The same calendar comparisons as app date inputs, or two visible event ranges.
import type { Static } from "typebox";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { addDays, todayIn } from "../dates/calendar.ts";
import { resolveComparison } from "../dates/compare.ts";
import { dateRangeProblems } from "../dates/expression.ts";
import { CommandError } from "../errors.ts";
import { lastDay } from "../events/event.ts";
import { eventsBetween } from "../events/file.ts";
import type { CompareInput } from "./schema.ts";

type Input = Static<typeof CompareInput>;
export async function comparisonQueries(
  input: Input,
  context: Context,
): Promise<[CubeQuery, CubeQuery]> {
  const modes =
    Number(input.baseline !== undefined) +
    Number(input.events !== undefined) +
    Number(input.dates !== undefined);
  if (modes !== 1) {
    throw new CommandError(
      "invalid_input",
      "Choose one comparison: a baseline query, dates with comparison, or two event IDs.",
    );
  }
  if (input.baseline !== undefined) {
    return [input.query, input.baseline];
  }
  if (input.events !== undefined) {
    const visible = await eventsBetween(context, {});
    const [currentId, baselineId] = input.events;
    const current = visible.find((event) => event.id === currentId);
    const baseline = visible.find((event) => event.id === baselineId);
    if (current === undefined || baseline === undefined) {
      throw new CommandError("not_found", "A comparison event is unavailable.");
    }
    return [
      dated(input.query, [current.dates.start, lastDay(current)]),
      dated(input.query, [baseline.dates.start, lastDay(baseline)]),
    ];
  }
  if (input.dates === undefined || input.comparison === undefined) {
    throw new CommandError("invalid_input", "Choose dates and a comparison.");
  }
  const problems = dateRangeProblems(input.dates, context.weekStart);
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
  const resolved = resolveComparison(
    input.dates,
    input.comparison,
    todayIn(context.timezone, context.now()),
    context.weekStart,
  );
  if (!resolved.ok) {
    throw new CommandError("invalid_input", resolved.reason);
  }
  return [
    dated(input.query, [resolved.current.start, addDays(resolved.current.end, -1)]),
    dated(input.query, [resolved.comparison.start, addDays(resolved.comparison.end, -1)]),
  ];
}

function dated(query: CubeQuery, dateRange: [string, string]): CubeQuery {
  const [time, ...rest] = query.timeDimensions ?? [];
  if (time === undefined || rest.length > 0 || time.granularity === undefined) {
    throw new CommandError(
      "invalid_input",
      "Period comparisons need one time dimension with a granularity.",
    );
  }
  return { ...query, timeDimensions: [{ ...time, dateRange }] };
}
