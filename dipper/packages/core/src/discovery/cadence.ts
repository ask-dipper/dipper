// Data-driven cadence inference over local timestamps (DST-safe via Intl.DateTimeFormat).
// Never hardcodes a weekday or hour: discovers weekly, weekday, daily, or monthly schedules
// from actual occurrence timestamps, and classifies patterns into "routine" vs "skill".
import { addDays } from "../dates/calendar.ts";
import type { DiscoveryConfig, SuggestionKind } from "./settings.ts";

export interface LocalParts {
  readonly day: string;
  readonly month: string;
  readonly weekday: string;
  readonly dayOfMonth: number;
  readonly hour: number;
}

export interface InferredCadence {
  readonly cadence: "weekly" | "weekdays" | "daily" | "monthly";
  readonly schedule: string;
}

const WEEKDAY_NAMES: Readonly<Record<string, string>> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

const WORKDAYS = new Set(["Mon", "Tue", "Wed", "Thu", "Fri"]);

export function localPartsOf(iso: string, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  const rawHour = Number(get("hour"));
  const year = get("year");
  const month = get("month");
  const day = get("day");
  return {
    day: `${year}-${month}-${day}`,
    month: `${year}-${month}`,
    weekday: get("weekday"),
    dayOfMonth: Number(day),
    hour: rawHour === 24 ? 0 : rawHour,
  };
}

/** Smallest arc (in hours) on a 24-hour clock covering all given hours. */
function hourSpread(hours: readonly number[]): number {
  if (hours.length <= 1) {
    return 0;
  }
  const sorted = [...hours].toSorted((a, b) => a - b);
  let maxGap = 24 - (sorted.at(-1) ?? 0) + (sorted[0] ?? 0);
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = (sorted[i] ?? 0) - (sorted[i - 1] ?? 0);
    if (gap > maxGap) {
      maxGap = gap;
    }
  }
  return 24 - maxGap;
}

function medianOf(values: readonly number[]): number {
  const sorted = [...values].toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function timeBucket(hour: number): string {
  if (hour >= 5 && hour <= 11) {
    return "morning";
  }
  if (hour >= 12 && hour <= 16) {
    return "afternoon";
  }
  if (hour >= 17 && hour <= 21) {
    return "evening";
  }
  return `around ${String(hour).padStart(2, "0")}:00`;
}

function mostCommonWeekday(locals: readonly LocalParts[]): LocalParts[] {
  const counts = new Map<string, LocalParts[]>();
  for (const item of locals) {
    const list = counts.get(item.weekday) ?? [];
    list.push(item);
    counts.set(item.weekday, list);
  }
  let top: LocalParts[] = [];
  for (const list of counts.values()) {
    if (list.length > top.length) {
      top = list;
    }
  }
  return top;
}

function detectWeekly(
  locals: readonly LocalParts[],
  config: DiscoveryConfig,
): InferredCadence | undefined {
  const top = mostCommonWeekday(locals);
  const uniqueDays = new Set(top.map((item) => item.day)).size;
  if (
    top.length / locals.length < config.cadenceMinMatch ||
    uniqueDays < Math.min(config.minCount, locals.length) ||
    hourSpread(top.map((item) => item.hour)) > config.cadenceHourSpread
  ) {
    return undefined;
  }
  const weekday = top[0]?.weekday ?? "Mon";
  const label = WEEKDAY_NAMES[weekday] ?? weekday;
  return {
    cadence: "weekly",
    schedule: `Every ${label} ${timeBucket(medianOf(top.map((i) => i.hour)))}`,
  };
}

function isNextDailyStep(prev: string, next: string, workdaysOnly: boolean): boolean {
  if (addDays(prev, 1) === next) {
    return true;
  }
  return workdaysOnly && addDays(prev, 3) === next;
}

function detectDaily(
  locals: readonly LocalParts[],
  config: DiscoveryConfig,
): InferredCadence | undefined {
  const uniqueDays = [...new Set(locals.map((item) => item.day))].toSorted();
  if (
    uniqueDays.length < 3 ||
    hourSpread(locals.map((item) => item.hour)) > config.cadenceHourSpread
  ) {
    return undefined;
  }
  const workdaysOnly = locals.every((item) => WORKDAYS.has(item.weekday));
  let matchedGaps = 0;
  for (let i = 1; i < uniqueDays.length; i += 1) {
    const prev = uniqueDays[i - 1];
    const next = uniqueDays[i];
    if (prev !== undefined && next !== undefined && isNextDailyStep(prev, next, workdaysOnly)) {
      matchedGaps += 1;
    }
  }
  if (matchedGaps / (uniqueDays.length - 1) < config.cadenceMinMatch) {
    return undefined;
  }
  const bucket = timeBucket(medianOf(locals.map((item) => item.hour)));
  return workdaysOnly
    ? { cadence: "weekdays", schedule: `Every weekday ${bucket}` }
    : { cadence: "daily", schedule: `Every day ${bucket}` };
}

function detectMonthly(
  locals: readonly LocalParts[],
  config: DiscoveryConfig,
): InferredCadence | undefined {
  const uniqueMonths = new Set(locals.map((item) => item.month)).size;
  if (uniqueMonths < 2) {
    return undefined;
  }
  const targetDay = medianOf(locals.map((item) => item.dayOfMonth));
  const matching = locals.filter((item) => Math.abs(item.dayOfMonth - targetDay) <= 2);
  if (matching.length / locals.length < config.cadenceMinMatch) {
    return undefined;
  }
  return { cadence: "monthly", schedule: `Monthly around day ${String(targetDay)}` };
}

/** Discovers whether a set of ISO timestamps follows a regular weekly, daily, or monthly cadence. */
export function inferCadence(
  instants: readonly string[],
  timezone: string,
  config: DiscoveryConfig,
): InferredCadence | undefined {
  if (instants.length < 2) {
    return undefined;
  }
  const locals = instants.map((iso) => localPartsOf(iso, timezone));
  return (
    detectWeekly(locals, config) ?? detectDaily(locals, config) ?? detectMonthly(locals, config)
  );
}

/** Chooses "routine" (when a cadence is found) or "skill" (repetition without cadence), respecting config. */
export function classifyPattern(
  cadence: InferredCadence | undefined,
  config: DiscoveryConfig,
): { readonly kind: SuggestionKind; readonly schedule?: string } | undefined {
  if (cadence !== undefined && config.kinds.includes("routine")) {
    return { kind: "routine", schedule: cadence.schedule };
  }
  if (!config.requireCadence && config.kinds.includes("skill")) {
    return { kind: "skill" };
  }
  return undefined;
}
