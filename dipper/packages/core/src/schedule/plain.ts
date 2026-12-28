// A schedule in plain choices, as the alert form offers them and routine.create takes them
// (concept/alerts.md#schedule), and the cron line each writes.
import Type, { type Static } from "typebox";
import { Weekday } from "../dates/calendar.ts";
import { strict } from "../strict.ts";

const Hour = Type.Integer({
  minimum: 0,
  maximum: 23,
  description: "The hour of the day in the client's time zone, from 0 to 23, such as 9 for 9 AM.",
});

export const PlainSchedule = Type.Union([
  Type.Object({ every: Type.Literal("hour") }, strict),
  Type.Object({ every: Type.Literal("day"), hour: Hour }, strict),
  Type.Object({ every: Type.Literal("week"), weekday: Weekday, hour: Hour }, strict),
]);
export type PlainSchedule = Static<typeof PlainSchedule>;

/** The days in cron's order, where Sunday is 0. */
export const CRON_DAYS: readonly Weekday[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/** The cron line, written as given or worked out from plain choices. */
export const cronLine = (schedule: string | PlainSchedule): string =>
  typeof schedule === "string" ? schedule.trim() : cronOf(schedule);

/** The cron line for the choice, on the hour. */
export function cronOf(schedule: PlainSchedule): string {
  switch (schedule.every) {
    case "hour":
      return "0 * * * *";
    case "day":
      return `0 ${String(schedule.hour)} * * *`;
    case "week":
      return `0 ${String(schedule.hour)} * * ${String(CRON_DAYS.indexOf(schedule.weekday))}`;
  }
}
