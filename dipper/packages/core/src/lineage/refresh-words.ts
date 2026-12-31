// Refresh rules and how often data arrives, in words. The chat and the app say the same ones.
import { clockTime } from "../schedule/clock.ts";
import type { Pace } from "./refresh-age.ts";
import type { RefreshRule } from "./refresh-schema.ts";

const HOUR = 60;
const DAY = 24 * HOUR;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Whether any load the model reads makes it due. It may still limit how old its data gets. */
export const isAutomatic = ({ after, at }: RefreshRule): boolean =>
  after === undefined && at === undefined;

/** Such as "orders_load, spend_load and touchpoints_load". */
export const named = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

const counted = (count: number, noun: string): string =>
  count === 1 ? noun : `${String(count)} ${noun}s`;

/** Such as "every 15 minutes", "hourly", "daily" or "every 3 days at most". */
export function paceWords(pace: Pace): string {
  if (pace === undefined) {
    return "at times that aren't known";
  }
  if (pace === HOUR) {
    return "hourly";
  }
  if (pace === DAY) {
    return "daily";
  }
  if (pace === 7 * DAY) {
    return "weekly";
  }
  if (pace < HOUR) {
    return `every ${counted(pace, "minute")}`;
  }
  return pace < DAY
    ? `every ${counted(Math.ceil(pace / HOUR), "hour")} or less`
    : `every ${counted(Math.ceil(pace / DAY), "day")} or less`;
}

/** How old data gets, such as "up to 25 hours old". */
export const ageWords = (age: number): string =>
  `up to ${
    age <= 4 * DAY
      ? counted(Math.ceil(age / HOUR), "hour").replace(/^hour$/u, "an hour")
      : `${String(Math.ceil(age / DAY))} days`
  } old`;

function daysWords(weekdays: readonly number[] = []): string {
  const days = weekdays.toSorted((one, other) => one - other);
  if (days.length === 0 || days.length === 7) {
    return "daily";
  }
  return days.join("") === "12345"
    ? "on weekdays"
    : `on ${named(days.map((day) => DAYS[day - 1] ?? ""))}`;
}

const timeWords = (at: string): string => clockTime(Number(at.slice(0, 2)), Number(at.slice(3)));

/** The whole rule on one line, its limit and the days its SQL reads again included. */
export function ruleInFull(rule: RefreshRule, titleOf?: (load: string) => string): string {
  const { maxAgeHours, rereadDays } = rule;
  return [
    ruleWords(rule, titleOf),
    ...(maxAgeHours === undefined
      ? []
      : [`with data at most ${counted(maxAgeHours, "hour").replace(/^hour$/u, "1 hour")} old`]),
    ...(rereadDays === undefined
      ? []
      : [`reading ${counted(rereadDays, "day").replace(/^day$/u, "1 day")} again`]),
  ].join(", ");
}

/** What makes the model due. Loads go by the names people gave them, where those are known. */
export function ruleWords(
  { after, at, weekdays }: RefreshRule,
  titleOf: (load: string) => string = (load) => load,
): string {
  if (after !== undefined) {
    const loads = named(after.map((load) => titleOf(load)));
    return after.length === 1
      ? `After ${loads} succeeds`
      : `After ${loads} all succeed for the same date`;
  }
  return at === undefined
    ? "Automatic, after any load it reads"
    : `At ${timeWords(at)} ${daysWords(weekdays)}`;
}
