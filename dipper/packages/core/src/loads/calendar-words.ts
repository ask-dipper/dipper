import { formatScheduledTime, scheduleInWords } from "../schedule/words.ts";
import type { CalendarTiming, CalendarWindow } from "./calendar.ts";

const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function daysOf(rule: CalendarWindow): string {
  if (rule.monthDay === "firstWeekday") {
    return "on the first weekday of each month";
  }
  if (rule.monthDay !== undefined) {
    return `on day ${String(rule.monthDay)} of each month`;
  }
  if (!rule.weekdays) {
    return "daily";
  }
  const days = rule.weekdays.toSorted((a, b) => a - b).join("");
  return days === "12345"
    ? "on weekdays"
    : `on ${rule.weekdays.map((day) => DAYS[day]).join(", ")}`;
}

function windowWords(rule: CalendarWindow): string {
  const minutes = rule.everyMinutes;
  const at =
    minutes === undefined
      ? rule.start
      : `Every ${String(minutes)} min, ${rule.start}–${rule.end ?? "24:00"}`;
  return `${at} ${daysOf(rule)}${rule.enabled === false ? " (off)" : ""}`;
}

function windows({ cron, value }: CalendarTiming): string {
  if (value.rules?.length === 0) {
    return "No time windows";
  }
  return value.after
    ? `After ${value.after.join(" and ")} succeed today`
    : (value.rules?.map(windowWords).join("; ") ?? scheduleInWords(cron));
}
export function calendarWords(timing: CalendarTiming, now: Date): string {
  const { value, zone } = timing;
  const parts = [windows(timing)];
  if (value.offsetMinutes !== undefined && value.offsetMinutes !== 0) {
    parts.push(`shifted ${String(value.offsetMinutes)} min`);
  }
  if (value.zone !== undefined) {
    parts.push(value.zone);
  }
  if (value.except) {
    parts.push(`except ${value.except.join(", ")}`);
  }
  if (value.pauseUntil !== undefined && Date.parse(value.pauseUntil) > now.getTime()) {
    const timeZone = value.zone ?? zone;
    parts.unshift(`Paused until ${formatScheduledTime(value.pauseUntil, timeZone)} ${timeZone}`);
  }
  return parts.join(" · ");
}
