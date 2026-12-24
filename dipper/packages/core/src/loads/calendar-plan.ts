// Plan the complete batch against one snapshot, including dependencies that
// already exist but aren't changing. No write or Dagster mutation in this file.
import { isDeepStrictEqual } from "node:util";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { fileAt, fileLog } from "../repo/git.ts";
import { CLIENT_YAML, scheduleSettings, type ScheduleSettings } from "./client-yaml.ts";
import { calendarPath, readCalendar, writeCalendar } from "./calendar-file.ts";
import { baseWindow } from "./calendar.ts";
import { resumeAt, possibleStarts, shortestGap, validateCalendar } from "./calendar-times.ts";
import { calendarWords } from "./calendar-words.ts";
import type {
  Calendar,
  CalendarEdit,
  CalendarPreview,
  CalendarRequest,
  CalendarTiming,
} from "./calendar.ts";
import { mustChangeSchedule } from "./connection-allows.ts";
import { loadListing } from "./guard.ts";
import {
  canPrecede,
  isAudit,
  type Load,
  type LoadList,
  type LoadSchedule,
  startsLoad,
} from "./runner.ts";

const PREFIX = "Change load schedules: ";
export const RESTORE = "Restore schedules after failed verification: ";
const MINUTES: Readonly<Record<string, number>> = {
  every_5_minutes: 5,
  every_15_minutes: 15,
  every_30_minutes: 30,
  hourly: 60,
  daily: 1440,
  weekly: 10080,
};
const invalid = (message: string) => new CommandError("invalid_input", message);
const conflict = () =>
  new CommandError(
    "conflict",
    "The schedule settings changed. Preview the current schedules before trying again.",
  );

interface Target {
  load: Load;
  schedule: LoadSchedule;
  path: string;
  timing: CalendarTiming;
}

export interface Planned extends Target {
  next: Calendar;
  skipAt?: number;
}

function find(
  { loads, failedLocations }: LoadList,
  settings: ScheduleSettings,
  job: string,
  name: string,
): Target {
  const load = loads.find((item) => item.name === job);
  const schedule = load?.schedules.find((item) => item.name === name);
  if (!load && failedLocations !== undefined && failedLocations.length > 0) {
    throw new CommandError("upstream", failedLocations.map(({ message }) => message).join(" "));
  }
  if (!load || !schedule) {
    throw new CommandError("not_found", `There is no ${name} on ${job}. Check load.list.`);
  }
  mustChangeSchedule(schedule);
  const path = calendarPath(job, schedule, settings);
  if (!schedule.calendar || path === undefined) {
    throw new CommandError(
      "not_set_up",
      `${schedule.name} has no editable calendar here. Check the connected Dipper Connectors version and the schedule in client.yaml.`,
    );
  }
  return { load, schedule, path, timing: schedule.calendar };
}

function minimum(schedule: LoadSchedule): number {
  const key = schedule.cadence?.allowed[0];
  const interval = key === undefined ? undefined : MINUTES[key];
  if (interval !== undefined) {
    return interval;
  }
  if (schedule.role === "daily_audit") {
    return 1440;
  }
  if (schedule.role === "weekly_audit") {
    return 10080;
  }
  throw invalid(`Dipper Connectors doesn't give a frequency limit for ${schedule.name}.`);
}

function pause(value: Calendar, at: number, now: Date): Calendar {
  if (at <= now.getTime()) {
    throw invalid("Pick a time in the future to resume.");
  }
  return {
    ...value,
    pauseUntil: new Date(Math.ceil(at / 1000) * 1000).toISOString().replace(".000Z", "Z"),
  };
}

function shifted(timing: CalendarTiming, minutes: number): Calendar {
  const { value, cron } = timing;
  if (value.after) {
    throw invalid("A dependency has no fixed start time to shift.");
  }
  const offsetMinutes = (value.offsetMinutes ?? 0) + minutes;
  if (Math.abs(offsetMinutes) > 10080) {
    throw invalid("Shift a schedule by at most a week.");
  }
  return { ...value, rules: value.rules ?? [baseWindow(cron)], offsetMinutes };
}

function edited(target: Target, input: CalendarEdit, now: Date): Pick<Planned, "next" | "skipAt"> {
  const { timing } = target;
  const { value } = timing;
  if ("calendar" in input) {
    return { next: input.calendar };
  }
  if ("reset" in input) {
    return { next: {} };
  }
  if ("shiftMinutes" in input) {
    return { next: shifted(timing, input.shiftMinutes) };
  }
  if ("resume" in input) {
    const { pauseUntil: _, ...resumed } = value;
    return { next: resumed };
  }
  if ("pauseUntil" in input) {
    return { next: pause(value, resumeAt(input.pauseUntil, value.zone ?? timing.zone), now) };
  }
  return skipNext(target, now);
}

function skipNext(target: Target, now: Date) {
  const { load, timing, schedule } = target;
  const { value } = timing;
  // Without a calendar Dagster owns the clock, including its spring adjustment.
  const tick = schedule.nextRunAt;
  const next =
    Object.keys(value).length === 0 && tick !== undefined && Date.parse(tick) > now.getTime()
      ? tick
      : possibleStarts(timing, now, 1)[0];
  if (next === undefined || !startsLoad(schedule, load.schedules)) {
    throw invalid(`${schedule.name} has no upcoming timed start to skip.`);
  }
  const skipAt = Date.parse(next);
  return { next: pause(value, skipAt + 1000, now), skipAt };
}

function regularInputs(loads: readonly Load[], plans: readonly Planned[]) {
  const parents = new Map<string, Set<string>>();
  for (const load of loads.filter(canPrecede)) {
    const needs = new Set<string>();
    // Only regular runs can satisfy another load's dependency.
    for (const schedule of load.schedules.filter((s) => !isAudit(s))) {
      const plan = plans.find((item) => item.schedule === schedule);
      const calendar = plan?.next ?? schedule.calendar?.value;
      for (const name of calendar?.after ?? []) {
        needs.add(name);
      }
    }
    parents.set(load.name, needs);
  }
  return parents;
}

function checkParents(loads: readonly Load[], plans: readonly Planned[]): void {
  const parents = regularInputs(loads, plans);
  const seen = new Set<string>();
  function visit(job: string, path: Set<string>): void {
    if (path.has(job)) {
      throw invalid(
        `This would create a dependency cycle through ${job}. Remove one of the links.`,
      );
    }
    if (seen.has(job)) {
      return;
    }
    const upstream = parents.get(job);
    if (!upstream) {
      throw invalid(
        `There is no upstream data source named ${job} in this code location. Choose a load from the same location in load.list.`,
      );
    }
    for (const name of upstream) {
      visit(name, new Set([...path, job]));
    }
    seen.add(job);
  }
  for (const plan of plans) {
    visit(plan.load.name, new Set());
    for (const input of plan.next.after ?? []) {
      visit(input, new Set());
    }
  }
}

// Check the destination of both a change and an undo. An old calendar with
// no enabled windows must remain readable so a developer can repair it.
function checkAuditWindows(plans: Planned[], undoing: boolean): void {
  for (const { path, next } of plans) {
    if (
      path.startsWith("sources.") &&
      path.includes(".schedule.audits.") &&
      next.rules?.every((rule) => rule.enabled === false) === true
    ) {
      const action = undoing ? "Undo would" : "This change would";
      throw invalid(
        `${action} leave the audit at ${path}.rules without any starts. Enable at least one window, reset to the preset, or pause until a specific time.`,
      );
    }
  }
}

function windowWarnings({ next, schedule, timing }: Planned): string[] {
  const warnings: string[] = [];
  if (next.rules) {
    const gap = shortestGap(next.rules);
    if (gap * 60 < (schedule.usualSeconds ?? 0)) {
      warnings.push("Runs usually take longer than this gap. Busy refreshes can skip a start.");
    }
    if (gap < 60) {
      warnings.push("Frequent starts may increase API use and cost.");
    }
    if (next.rules.every((rule) => rule.enabled === false)) {
      warnings.push("No windows are enabled. Data may go stale.");
    } else if (
      !timing.value.after &&
      gap > shortestGap(timing.value.rules ?? [baseWindow(timing.cron)])
    ) {
      warnings.push("Reports may be out of date for longer between starts.");
    }
  }
  return warnings;
}

function missedStarts(plan: Planned, now: Date, clock: Intl.DateTimeFormat): string[] {
  const { next, timing, load, schedule } = plan;
  if (
    !startsLoad(schedule, load.schedules) ||
    next.pauseUntil === undefined ||
    Date.parse(next.pauseUntil) <= now.getTime()
  ) {
    return [];
  }
  const { pauseUntil, ...value } = next;
  const missed =
    plan.skipAt === undefined
      ? possibleStarts({ ...timing, value }, now, 4).filter(
          (at) => Date.parse(at) < Date.parse(pauseUntil),
        )
      : [new Date(plan.skipAt).toISOString()];
  const notes = missed.length
    ? [
        `Skipped starts: ${missed
          .slice(0, 3)
          .map((at) => clock.format(new Date(at)))
          .join("; ")}${missed.length > 3 ? "; …" : ""}.`,
      ]
    : [];
  return [
    ...notes,
    "Queued and running work continues. Missed starts are not replayed. Later refreshes catch up tracked days, not past snapshots.",
  ];
}

function warn(plan: Planned): string[] {
  const { load, schedule, next } = plan;
  const warnings: string[] = [];
  if (!schedule.on) {
    warnings.push("This schedule stays off. Turning it on is a separate step.");
  }
  if (next.after) {
    warnings.push(
      "Wait for all inputs to succeed on the same local day and for the minimum interval since the previous start. Run once that day, even after a retry.",
    );
  }
  warnings.push(...windowWarnings(plan));
  if (schedule.role !== undefined && schedule.role !== "refresh") {
    warnings.push(
      "An audit waits while its refresh is off. Less frequent checks can delay corrections.",
    );
  }
  if (schedule.role === "refresh" && load.schedules.some((s) => isAudit(s) && s.on)) {
    warnings.push(
      "Audit schedules keep their own timing. Select those too to pause the whole load.",
    );
  }
  return warnings;
}

function review(plan: Planned, now: Date): CalendarPreview["changes"][number] {
  const { load, schedule, timing, next } = plan;
  const after = { ...timing, value: next };
  const zone = next.zone ?? timing.zone;
  const clock = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  });
  const instants = startsLoad(schedule, load.schedules) ? possibleStarts(after, now, 5) : [];
  return {
    load: load.name,
    schedule: schedule.name,
    title: `${load.title} · ${schedule.title}`,
    on: schedule.on,
    before: calendarWords(timing, now),
    after: calendarWords(after, now),
    zone,
    next: instants.map((at) => clock.format(new Date(at))),
    warnings: [...warn(plan), ...missedStarts(plan, now, clock)],
  };
}

function batch(plans: Planned[], text: string): string {
  const seen = new Set<string>();
  let result = text;
  for (const plan of plans) {
    if (seen.has(plan.path)) {
      throw invalid("Include each schedule only once in a batch.");
    }
    seen.add(plan.path);
    validateCalendar(plan.next, minimum(plan.schedule));
    result = writeCalendar(result, plan.path, plan.timing.value, plan.next);
  }
  return result;
}

/** Skip only a recorded, exact reversal of a failed calendar operation. */
async function lastBatch(repoDir: string) {
  const history = await fileLog(repoDir, CLIENT_YAML);
  for (let i = 0; i < history.length; i += 2) {
    const restored = history[i];
    const failed = history[i + 1];
    if (!failed || restored?.message !== RESTORE + failed.commit) {
      return restored;
    }
    if (!failed.message.startsWith(PREFIX) && !failed.message.startsWith(`Undo ${PREFIX}`)) {
      throw conflict();
    }
    const [after, before] = await Promise.all([
      fileAt(repoDir, restored.commit, CLIENT_YAML),
      fileAt(repoDir, `${failed.commit}^`, CLIENT_YAML),
    ]);
    if (after === undefined || before !== after) {
      throw conflict();
    }
  }
  return undefined;
}

async function undo(repoDir: string, commit: string, listing: LoadList, before: string) {
  const last = await lastBatch(repoDir);
  if (
    last === undefined ||
    !last.message.startsWith(PREFIX) ||
    (commit !== "latest" && commit !== last.commit)
  ) {
    throw conflict();
  }
  const [current, prior] = await Promise.all([
    fileAt(repoDir, last.commit, CLIENT_YAML),
    fileAt(repoDir, `${last.commit}^`, CLIENT_YAML),
  ]);
  if (prior === undefined || current !== before) {
    throw conflict();
  }
  const settings = scheduleSettings(before);
  const plans = last.message
    .slice(PREFIX.length)
    .split(", ")
    .map((pair) => {
      const [job = "", name = ""] = pair.split("/");
      const target = find(listing, settings, job, name);
      if (!isDeepStrictEqual(readCalendar(before, target.path), target.timing.value)) {
        throw conflict();
      }
      return { ...target, next: readCalendar(prior, target.path) };
    });
  // Don't trust a commit subject to authorize a whole-file restore. Only the
  // exact output of replaying the named calendar changes may be reversed.
  const replay = plans.map((plan) => ({
    ...plan,
    timing: { ...plan.timing, value: plan.next },
    next: readCalendar(before, plan.path),
  }));
  if (batch(replay, prior) !== before) {
    throw conflict();
  }
  return { plans, text: prior, message: `Undo ${last.message}` };
}

function changes(listing: LoadList, edits: CalendarEdit[], before: string, now: Date) {
  const settings = scheduleSettings(before);
  const plans = edits.map((edit) => {
    const target = find(listing, settings, edit.load, edit.schedule);
    return { ...target, ...edited(target, edit, now) };
  });
  const text = batch(plans, before);
  const message =
    PREFIX + plans.map(({ load, schedule }) => `${load.name}/${schedule.name}`).join(", ");
  return { plans, text, message };
}

export async function calendarPlan(
  context: Context,
  request: CalendarRequest,
  before: string | undefined,
): Promise<{ plans: Planned[]; text: string; message: string; preview: CalendarPreview }> {
  if (before === undefined) {
    throw new CommandError("not_found", "The client repo has no client.yaml.");
  }
  const listing = await loadListing(context);
  const now = context.now();
  const result =
    "undo" in request
      ? await undo(context.repoDir, request.undo, listing, before)
      : changes(listing, request.changes, before, now);
  checkAuditWindows(result.plans, "undo" in request);
  // Dipper Connectors validates inputs within one code location's definitions.
  for (const location of new Set(result.plans.map((plan) => plan.load.location))) {
    checkParents(
      listing.loads.filter((load) => load.location === location),
      result.plans.filter((plan) => plan.load.location === location),
    );
  }
  const states = result.plans.map(({ schedule, load, timing }) => [
    load.location,
    schedule.on,
    timing,
  ]);
  const reviewed = result.plans.map((plan) => review(plan, now));
  const version = hashOf(JSON.stringify([before, result.text, result.message, states, reviewed]));
  const preview = { version, changes: reviewed };
  return { ...result, preview };
}

export function settled(
  plans: readonly Planned[],
  loads: readonly Load[],
  restore: boolean,
): boolean {
  return plans.every(({ load, schedule, timing, next }) => {
    const current = loads
      .find((item) => item.name === load.name && item.location === load.location)
      ?.schedules.find((s) => s.name === schedule.name);
    // A switch may change independently outside Dipper. Never roll back
    // a verified clock because someone switched its schedule.
    return isDeepStrictEqual(current?.calendar, {
      ...timing,
      value: restore ? timing.value : next,
    });
  });
}
