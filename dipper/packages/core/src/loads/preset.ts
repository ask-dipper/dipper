// The regular timing under a schedule's calendar: how often it runs, and at what time of day
// (concept/data-stack.md#changing-how-often-a-load-runs). Dipper Connectors turns both into a cron
// line, and picks the minute, and the hour of a daily or weekly start, where client.yaml doesn't.
import { nameInWords } from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import { cadenceAdvice, isTimed, runsAt } from "./cadence.ts";
import {
  hasCustomTiming,
  type Calendar,
  type CalendarTiming,
  type PresetEdit,
} from "./calendar.ts";
import type { ScheduleFile } from "./client-yaml.ts";
import { dailyAuditPath, readSetting, type ScheduleSetting } from "./calendar-file.ts";
import type { Load, LoadSchedule } from "./runner.ts";

interface Change {
  readonly path: string;
  readonly timing: CalendarTiming;
  readonly from: ScheduleSetting;
  readonly to: ScheduleSetting;
}

const invalid = (message: string) => new CommandError("invalid_input", message);

/** The clock a schedule runs on. One without a calendar has only its cron line. */
export const clockOf = ({ calendar, cron, timeZone }: LoadSchedule): CalendarTiming =>
  calendar ?? { cron, zone: timeZone ?? "UTC", value: {} };

/** A preset must not look set while a calendar still controls the clock. */
function mustHaveNoCalendar(calendar: Calendar, now: Date): void {
  if (hasCustomTiming(calendar, now.getTime())) {
    throw invalid(
      "This schedule uses custom timing. Change its calendar, or reset it before choosing how often or when it runs.",
    );
  }
}

const fixedTimes = ({ name }: LoadSchedule, what: string) =>
  invalid(`${name} runs at times Dipper Connectors sets, so its ${what} can't change here.`);

/** An audit always starts at a time of day, and a refresh only when it runs daily or weekly. */
const hasTime = (cadence: string | undefined): boolean => cadence === undefined || isTimed(cadence);

function mustTakeTime(schedule: LoadSchedule, cadence: string | undefined): void {
  if ((schedule.cadence ?? schedule).timeSetting === undefined) {
    throw fixedTimes(schedule, "time of day");
  }
  if (cadence !== undefined && !isTimed(cadence)) {
    throw invalid(
      `${schedule.name} runs ${nameInWords(cadence).toLowerCase()}, which has no time of day. Only a daily or weekly schedule takes one.`,
    );
  }
}

/** The settings after choosing how often or when a schedule runs. */
export function preset(
  { schedule, from }: { readonly schedule: LoadSchedule; readonly from: ScheduleSetting },
  edit: PresetEdit,
  now: Date,
): ScheduleSetting {
  mustHaveNoCalendar(from.calendar, now);
  if ("cadence" in edit && schedule.cadence === undefined) {
    throw fixedTimes(schedule, "cadence");
  }
  const cadence = "cadence" in edit ? edit.cadence : from.cadence;
  if (edit.at !== undefined) {
    mustTakeTime(schedule, cadence);
    return { ...from, cadence, at: edit.at };
  }
  return { ...from, cadence, at: hasTime(cadence) ? from.at : undefined };
}

export function checkCadence(
  { name, cadence }: LoadSchedule,
  from: ScheduleSetting,
  to: ScheduleSetting,
): void {
  const allowed = cadence?.allowed ?? [];
  if (to.cadence !== undefined && to.cadence !== from.cadence && !allowed.includes(to.cadence)) {
    throw invalid(
      `${name} can run ${nameInWords(allowed[0] ?? "").toLowerCase()} at the fastest. It takes ${allowed.join(", ")}.`,
    );
  }
}

/** Whether the change makes a refresh daily or weekly, which leaves no room for a daily audit. */
const dropsDailyAudit = ({ from, to }: Change): boolean =>
  to.cadence !== undefined && to.cadence !== from.cadence && isTimed(to.cadence);

/** Refuses to lose a daily audit's calendar, or an edit to it, with the refresh's new cadence. */
export function checkDailyAudits(plans: readonly Change[], file: ScheduleFile, now: Date): void {
  for (const { path } of plans.filter(dropsDailyAudit)) {
    const audit = dailyAuditPath(path);
    if (
      plans.some((plan) => plan.path === audit) ||
      hasCustomTiming(readSetting(file, audit).calendar, now.getTime())
    ) {
      throw invalid(
        "Running daily or weekly removes the daily audit and its custom settings. Change the refresh's calendar instead, or reset the daily audit first.",
      );
    }
  }
}

/** The start of the cron line of a schedule that runs at a time of day. */
const cronAt = (at: string): string =>
  `${String(Number(at.slice(3)))} ${String(Number(at.slice(0, 2)))} `;

/** Whether a cron line is one Dipper Connectors gives the new settings. */
export function fits(cron: string, { from, to }: Change): boolean {
  if (to.cadence !== undefined && !runsAt(to.cadence, cron)) {
    return false;
  }
  return to.at === undefined
    ? from.at === undefined || !cron.startsWith(cronAt(from.at))
    : cron.startsWith(cronAt(to.at));
}

/** The clock after the change, or undefined where Dipper Connectors has yet to pick the time. */
export function timingAfter(change: Change): CalendarTiming | undefined {
  const { timing, from, to } = change;
  const after = { ...timing, value: to.calendar };
  const same = to.cadence === from.cadence && to.at === from.at;
  // Dagster may still have the times from before client.yaml's last change.
  if (same && (Object.keys(to.calendar).length > 0 || fits(timing.cron, change))) {
    return after;
  }
  if (to.at === undefined) {
    return undefined;
  }
  const days = timing.cron.split(" ").slice(2).join(" ");
  const everyDay = to.cadence === "weekly" ? "* * 0" : "* * *";
  return { ...after, cron: cronAt(to.at) + (to.cadence === from.cadence ? days : everyDay) };
}

/** When it runs after the change, where Dipper Connectors has yet to pick the time. */
export function pickedWords({ to: { cadence } }: Change): string {
  const often = cadence === undefined ? "" : nameInWords(cadence);
  if (cadence !== undefined && !isTimed(cadence)) {
    return often;
  }
  return `${often === "" ? "At" : `${often}, at`} a time Dipper Connectors picks`;
}

/** A warning that runs can overlap, for a source from the standard library. */
function overlap(cadence: string, load: Load, schedule: LoadSchedule): string[] {
  const allowed = load.origin === "library" ? (schedule.cadence?.allowed ?? []) : [];
  const steady = allowed.find((each) => cadenceAdvice(allowed, each) === "recommended");
  return steady !== undefined && cadenceAdvice(allowed, cadence) === "can_overlap"
    ? [`At this speed, runs can overlap. ${nameInWords(steady)} is recommended.`]
    : [];
}

/** What a new cadence risks, and the settings it takes out. */
export function presetWarnings(
  change: Change & { readonly load: Load; readonly schedule: LoadSchedule },
): string[] {
  const { load, schedule, from, to } = change;
  if (to.cadence === undefined || to.cadence === from.cadence) {
    return [];
  }
  const warnings = overlap(to.cadence, load, schedule);
  if (from.at !== undefined && to.at === undefined) {
    warnings.push(`This removes its time of day, ${from.at}.`);
  }
  if (dropsDailyAudit(change) && load.schedules.some(({ role }) => role === "daily_audit")) {
    warnings.push("This removes the daily audit.");
  }
  return warnings;
}
