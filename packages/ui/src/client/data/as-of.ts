// "As of 6:00 AM" on an app's filter bar (concept/interface.md#app-and-hub-pages): the time up to
// which the page's data is known to be complete. Each dataset.run says it for its own data
// (concept/data-stack.md#freshness), and the page is only as complete as its oldest dataset.
import { formatDateTime, formatterIn, todayIn } from "@dipper/core/browser";
import type { DatasetAnswer } from "../api.ts";
import type { Load } from "./load.ts";

/**
 * The oldest time among the datasets that loaded, as an ISO instant. Undefined until one loads,
 * and when one loaded without knowing its time, since the page can't then say how complete it is.
 * A dataset that failed shows its own error, so it doesn't count.
 */
export function pageAsOf(datasets: ReadonlyMap<string, Load<DatasetAnswer>>): string | undefined {
  const loaded = [...datasets.values()].flatMap((load) =>
    load.state === "loaded" ? [load.value.asOf] : [],
  );
  const times = loaded.flatMap((asOf) => (typeof asOf === "string" ? [asOf] : []));
  if (times.length === 0 || times.length < loaded.length) {
    return undefined;
  }
  return times.reduce((oldest, time) => (Date.parse(time) < Date.parse(oldest) ? time : oldest));
}

const timeIn = formatterIn({ hour: "numeric", minute: "2-digit" });
const datedTimeIn = formatterIn({
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** The time of day in the client's time zone, such as "6:00 AM". */
export const clockTime = (time: Date, timezone: string): string =>
  formatDateTime(timeIn(timezone), time);

/** A time today in the client's time zone as "6:00 AM", and an earlier one as "Nov 8, 11:30 PM". */
export function formatAsOf(asOf: string, timezone: string, now: Date): string {
  const time = new Date(asOf);
  const sameDay = todayIn(timezone, time) === todayIn(timezone, now);
  return sameDay ? clockTime(time, timezone) : formatDateTime(datedTimeIn(timezone), time);
}
