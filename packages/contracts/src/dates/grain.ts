// The sizes of a dataset's time buckets (concept/datasets.md#dates): a calendar unit, or part of
// a day. Cube returns a bucket as its start on the client's clock, such as 2026-11-14T13:30:00.000.
import Type, { type Static } from "typebox";
import { Unit } from "./calendar.ts";

/** How many minutes each bucket shorter than a day covers. */
const MINUTES = {
  minute: 1,
  minute_5: 5,
  minute_10: 10,
  minute_15: 15,
  minute_30: 30,
  hour: 60,
} as const;

export const SubDay = Type.Enum([
  "minute",
  "minute_5",
  "minute_10",
  "minute_15",
  "minute_30",
  "hour",
]);
export type SubDay = Static<typeof SubDay>;

/** A dataset's bucket size: minute to year. */
export const Grain = Type.Union([SubDay, Unit], {
  description:
    "The size of the time buckets: minute, minute_5, minute_10, minute_15, minute_30, hour, day, week, month, quarter, or year.",
});
export type Grain = Static<typeof Grain>;

/**
 * The minutes in a bucket shorter than a day, or undefined for a day or longer. Reads Cube's
 * name for a granularity as well, such as week_sunday.
 */
export function minutesOf(grain: string): number | undefined {
  return Object.entries(MINUTES).find(([name]) => name === grain)?.[1];
}

/** The buckets Cube has no granularity for, which each time dimension that uses one must add. */
export function customMinutes(grain: string): number | undefined {
  const minutes = minutesOf(grain);
  return minutes === undefined || grain === "minute" || grain === "hour" ? undefined : minutes;
}

/** How to add a bucket of minutes to a time dimension in the Cube model. */
function customMinutesHint(grain: string, minutes: number): string {
  return `granularities: [{ name: ${grain}, interval: ${String(minutes)} minutes }]`;
}

/** What to say when a time dimension lacks a custom granularity a query buckets it by. */
export function missingGranularity(dimension: string, grain: string): string {
  const minutes = customMinutes(grain);
  const missing = `${dimension} has no ${grain} granularity in the Cube model.`;
  return minutes === undefined
    ? missing
    : `${missing} Add it to the dimension: ${customMinutesHint(grain, minutes)}.`;
}

export function isSubDay(grain: Grain): grain is SubDay {
  return minutesOf(grain) !== undefined;
}

/** A local time to the minute, such as 2026-11-14T13:30, moved by minutes. */
export function addMinutes(time: string, minutes: number): string {
  const moved = new Date(Date.parse(`${time.slice(0, 16)}:00Z`) + minutes * 60_000);
  return moved.toISOString().slice(0, 16);
}

/** The clock time in the zone as Cube writes a bucket, such as 2026-11-14T13:30:00.000. */
export function clockIn(timezone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  const day = `${part("year")}-${part("month")}-${part("day")}`;
  return `${day}T${part("hour")}:${part("minute")}:${part("second")}.000`;
}
