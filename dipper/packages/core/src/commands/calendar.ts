import { NOTHING } from "../strict.ts";
import { defineCommand } from "../command.ts";
import { CalendarResult } from "../dates/calendar.ts";

export const calendarGet = defineCommand({
  name: "calendar.get",
  description:
    "Returns the day the client's weeks start on, and the client's time zone, which sets today. Every week in a date filter, comparison, and chart starts on it, so a date filter's is and is_not list weeks by that day.",
  input: NOTHING,
  output: CalendarResult,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) =>
    Promise.resolve({ result: { weekStart: context.weekStart, timezone: context.timezone } }),
});
