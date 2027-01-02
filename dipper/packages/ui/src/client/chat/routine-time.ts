// Formats scheduled routine timestamps in the client's time zone for header strips and
// pending one-off follow-up bars.
import { daysBetween, formatterIn, todayIn } from "@dipper/core/browser";
import { clockTime } from "../data/as-of.ts";
import type { Clock } from "../data/clock.ts";
import { useRefreshedAt } from "../data/refresh.ts";
import { dayOf } from "../data/when.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";

const weekdayIn = formatterIn({ weekday: "short" });

/** What an upcoming run is written against, kept to the minute so "Tomorrow" turns to "Today". */
export function useRunClock(pinned: Date | undefined): Clock {
  const at = useRefreshedAt(pinned === undefined ? 60_000 : undefined);
  const { look } = useAnswerTools();
  const { timezone } = look.state === "loaded" ? look.value : PLAIN_LOOK;
  return { now: pinned ?? new Date(at), timezone };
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
  const time = clockTime(at, timezone);
  const diff = daysBetween(todayIn(timezone, now), todayIn(timezone, at));
  if (diff === 0) {
    return `Today, ${time}`;
  }
  if (diff === 1) {
    return `Tomorrow, ${time}`;
  }
  if (diff > 1 && diff < 7) {
    return `${weekdayIn(timezone).format(at)}, ${time}`;
  }
  return `${dayOf(iso, now, timezone)}, ${time}`;
}
