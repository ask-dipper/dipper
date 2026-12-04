// Formats scheduled routine timestamps in the client's time zone for header strips and
// pending one-off follow-up bars.
import { daysBetween, todayIn } from "@dipper/core/browser";
import { dayOf } from "../data/when.ts";

const LOCALE = "en-US";

function timeText(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  })
    .format(at)
    .replaceAll("\u202f", " ");
}

/**
 * Formats an upcoming scheduled run relative to `now` in `timezone`, such as "Today, 9:00 AM",
 * "Tomorrow, 9:00 AM", "Mon, 9:00 AM", or "Dec 14, 9:00 AM".
 */
export function formatNextRun(iso: string, now: Date, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return iso;
  }
  const time = timeText(at, timezone);
  const diff = daysBetween(todayIn(timezone, now), todayIn(timezone, at));
  if (diff === 0) {
    return `Today, ${time}`;
  }
  if (diff === 1) {
    return `Tomorrow, ${time}`;
  }
  if (diff > 1 && diff < 7) {
    const weekday = new Intl.DateTimeFormat(LOCALE, {
      timeZone: timezone,
      weekday: "short",
    }).format(at);
    return `${weekday}, ${time}`;
  }
  return `${dayOf(iso, now, timezone)}, ${time}`;
}
