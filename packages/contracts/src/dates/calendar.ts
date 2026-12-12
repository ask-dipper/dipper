// Calendar arithmetic on plain dates such as "2026-11-18". A Date at UTC midnight carries each
// date, so no local time zone or daylight saving change can shift a day.
import Type, { type Static } from "typebox";
import { CommandError } from "../errors.ts";

export const Weekday = Type.Enum([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);
export type Weekday = Static<typeof Weekday>;

/** What calendar.get returns: the day weeks start on, and the client's time zone. */
export const CalendarResult = Type.Object({ weekStart: Weekday, timezone: Type.String() });
export type CalendarResult = Static<typeof CalendarResult>;

export const Unit = Type.Enum(["day", "week", "month", "quarter", "year"]);
export type Unit = Static<typeof Unit>;

/** A calendar date. The format check refuses dates that don't exist, such as 2026-02-30. */
export const Day = Type.String({ format: "date", description: "A date, such as 2026-11-18." });

/** Matches Date#getUTCDay, where Sunday is 0. */
const WEEKDAY_NUMBER: Readonly<Record<Weekday, number>> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const MONTHS: Readonly<Record<"month" | "quarter" | "year", number>> = {
  month: 1,
  quarter: 3,
  year: 12,
};

const DAY_MS = 86_400_000;

function toDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function toDay(date: Date): string {
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 1 || year > 9999) {
    throw new CommandError("invalid_input", "Dates must fall between the years 0001 and 9999.");
  }
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, count: number): string {
  return toDay(new Date(toDate(day).getTime() + count * DAY_MS));
}

/**
 * Moves a date by whole units. A month, quarter, or year keeps the day of the month when it
 * exists and otherwise takes the month's last day, so March 31 less a month is February 28.
 */
export function addUnits(day: string, count: number, unit: Unit): string {
  if (unit === "day" || unit === "week") {
    return addDays(day, unit === "week" ? count * 7 : count);
  }
  const date = toDate(day);
  const dayOfMonth = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count * MONTHS[unit]);
  const monthLength = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(dayOfMonth, monthLength));
  return toDay(date);
}

/** The first day of the period that holds the date. Weeks start on the client's week start. */
export function startOf(day: string, unit: Unit, weekStart: Weekday): string {
  const date = toDate(day);
  switch (unit) {
    case "day":
      return day;
    case "week":
      return addDays(day, -((date.getUTCDay() - WEEKDAY_NUMBER[weekStart] + 7) % 7));
    case "month":
    case "quarter":
    case "year": {
      const months = MONTHS[unit];
      const month = Math.floor(date.getUTCMonth() / months) * months;
      return toDay(new Date(Date.UTC(date.getUTCFullYear(), unit === "year" ? 0 : month, 1)));
    }
  }
}

/** The number of days from the first date to the second, negative when the second is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);
}

/** The first date in 2024 on the weekday, used as a custom week's origin in the Cube model. */
export function weekOrigin(weekStart: Weekday): string {
  // January 1, 2024 was a Monday.
  return addDays("2024-01-01", (WEEKDAY_NUMBER[weekStart] + 6) % 7);
}

/**
 * One formatter per label style. A page or server usually works in just one client's time zone,
 * so keep only the last zone. The formatter still looks up the offset for each instant.
 */
export function formatterIn(options: Intl.DateTimeFormatOptions) {
  let last: { zone: string; format: Intl.DateTimeFormat } | undefined;
  return (zone: string): Intl.DateTimeFormat => {
    if (last === undefined || last.zone !== zone) {
      last = { zone, format: new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone }) };
    }
    return last.format;
  };
}

const dateIn = formatterIn({ year: "numeric", month: "2-digit", day: "2-digit" });

/** Today's date in the time zone, such as the client's. */
export function todayIn(timezone: string, now: Date): string {
  const parts = dateIn(timezone).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
