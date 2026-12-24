import type { DynamicSummary } from "@dipper/contracts";
import { daysBetween, todayIn } from "../dates/calendar.ts";
import { lastDue, parseCron } from "../schedule/cron.ts";

/** An interval in hours counts elapsed time. Days and weeks follow the workspace clock,
 * including changes of month and daylight saving. A late visit catches up only once. */
export function summaryDue(
  refresh: NonNullable<DynamicSummary["refresh"]>,
  updatedAt: string,
  timezone: string,
  now: Date,
): boolean {
  if (refresh.kind === "manual" || refresh.kind === "freshness") {
    return false;
  }
  const since = new Date(updatedAt);
  if (refresh.kind === "interval" && refresh.unit === "hours") {
    return now.getTime() - since.getTime() >= refresh.every * 3_600_000;
  }
  const [hour, minute] = refresh.time.split(":");
  const day = refresh.kind === "weekly" ? String(refresh.weekday) : "*";
  const cron = parseCron(`${String(Number(minute))} ${String(Number(hour))} * * ${day}`);
  const due = lastDue(cron, timezone, { since, now });
  if (due === undefined || refresh.kind !== "interval") {
    return due !== undefined;
  }
  return daysBetween(todayIn(timezone, since), todayIn(timezone, due)) >= refresh.every;
}
