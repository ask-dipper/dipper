// Plan the complete batch against one snapshot, including dependencies that
// already exist but aren't changing. No write or Dagster mutation in this file.
import { isDeepStrictEqual } from "node:util";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { fileAt, fileLog } from "../repo/git.ts";
import { CLIENT_YAML, scheduleSettings, type ScheduleSettings } from "./client-yaml.ts";
import { calendarPath, readSetting, type ScheduleSetting, writeSetting } from "./calendar-file.ts";
import { intervalOf } from "./cadence.ts";
import { baseWindow } from "./calendar.ts";
import { resumeAt, possibleStarts, shortestGap, validateCalendar } from "./calendar-times.ts";
import type {
  Calendar,
  CalendarEdit,
  CalendarPreview,
  CalendarRequest,
  CalendarTiming,
  PresetEdit,
} from "./calendar.ts";
import { calendarWords } from "./calendar-words.ts";
import { mustChangeSchedule } from "./connection-allows.ts";
import {
  checkCadence,
  checkDailyAudits,
  clockOf,
  fits,
  preset,
  presetWarnings,
  pickedWords,
  timingAfter,
} from "./preset.ts";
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
const invalid = (message: string) => new CommandError("invalid_input", message);
const conflict = () =>
  new CommandError(
    "conflict",
    "The schedule settings changed. Preview the current schedules before trying again.",
  );

const notEditable = ({ name }: LoadSchedule) =>
  new CommandError(
    "not_set_up",
    `${name} has no editable timing here. Check the connected Dipper Connectors version and the schedule in client.yaml.`,
  );

interface Target {
  load: Load;
  schedule: LoadSchedule;
  /** Where client.yaml keeps its calendar, beside its cadence and time of day. */
  path: string;
  /** The clock Dagster has now. */
  timing: CalendarTiming;
  from: ScheduleSetting;
}

export interface Planned extends Target {
  to: ScheduleSetting;
  skipAt?: number;
}

function find(
  { loads, failedLocations }: LoadList,
  before: { readonly text: string; readonly settings: ScheduleSettings },
  { load: job, schedule: name }: { readonly load: string; readonly schedule: string },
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
  const path = calendarPath(job, schedule, before.settings);
  if (path === undefined) {
    throw notEditable(schedule);
  }
  const timing = clockOf(schedule);
  const from = readSetting(before.text, path);
  if (!isDeepStrictEqual(from.calendar, timing.value)) {
    throw new CommandError(
      "conflict",
      `Dagster and client.yaml disagree about ${path}. Reload the schedules before editing.`,
    );
  }
  return { load, schedule, path, timing, from };
}

function minimum(schedule: LoadSchedule): number {
  const key = schedule.cadence?.allowed[0];
  const interval = key === undefined ? undefined : intervalOf(key);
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

/** What the edit makes of the calendar, with the start a skip leaves out. */
function edited(target: Target, input: Exclude<CalendarEdit, PresetEdit>, now: Date) {
  const { timing, schedule } = target;
  const { value } = timing;
  if (schedule.calendar === undefined) {
    throw notEditable(schedule);
  }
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

function planned(target: Target, input: CalendarEdit, now: Date): Planned {
  if ("cadence" in input || "at" in input) {
    return { ...target, to: preset(target, input, now) };
  }
  const { next, ...skip } = edited(target, input, now);
  return { ...target, to: { ...target.from, calendar: next }, ...skip };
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
      const calendar = plan?.to.calendar ?? schedule.calendar?.value;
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
  for (const { load, to } of plans.filter((plan) => plan.to.calendar.after)) {
    for (const name of [load.name, ...(to.calendar.after ?? [])]) {
      visit(name, new Set());
    }
  }
}

// Check the destination of both a change and an undo. An old calendar with
// no enabled windows must remain readable so a developer can repair it.
function checkAuditWindows(plans: Planned[], undoing: boolean): void {
  for (const { path, to } of plans) {
    if (
      path.startsWith("sources.") &&
      path.includes(".schedule.audits.") &&
      to.calendar.rules?.every((rule) => rule.enabled === false) === true
    ) {
      const action = undoing ? "Undo would" : "This change would";
      throw invalid(
        `${action} leave the audit at ${path}.rules without any starts. Enable at least one window, reset to the preset, or pause until a specific time.`,
      );
    }
  }
}

function windowWarnings({ to: { calendar: next }, schedule, timing }: Planned): string[] {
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
  const { timing, load, schedule } = plan;
  const next = plan.to.calendar;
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
  const { load, schedule, to } = plan;
  const warnings: string[] = [];
  if (!schedule.on) {
    warnings.push("This schedule is off, and changing its times doesn’t turn it on.");
  }
  if (to.calendar.after) {
    warnings.push(
      "Wait for all inputs to succeed on the same local day and for the minimum interval since the previous start. Run once that day, even after a retry.",
    );
  }
  warnings.push(...windowWarnings(plan), ...presetWarnings(plan));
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
  const { load, schedule, timing } = plan;
  const after = timingAfter(plan);
  const zone = plan.to.calendar.zone ?? timing.zone;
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
  const instants =
    after !== undefined && startsLoad(schedule, load.schedules)
      ? possibleStarts(after, now, 5)
      : [];
  return {
    load: load.name,
    schedule: schedule.name,
    title: `${load.title} · ${schedule.title}`,
    on: schedule.on,
    before: calendarWords(timing, now),
    after: after === undefined ? pickedWords(plan) : calendarWords(after, now),
    zone,
    next: instants.map((at) => clock.format(new Date(at))),
    warnings: [...warn(plan), ...missedStarts(plan, now, clock)],
  };
}

function check(plans: readonly Planned[]): void {
  const paths = plans.map(({ path }) => path);
  if (new Set(paths).size !== paths.length) {
    throw invalid("Include each schedule only once in a batch.");
  }
  for (const { schedule, from, to } of plans) {
    checkCadence(schedule, from, to);
    if (Object.keys(to.calendar).length > 0) {
      validateCalendar(to.calendar, minimum(schedule));
    }
  }
}

const batch = (text: string, plans: readonly Pick<Planned, "path" | "to">[]): string =>
  plans.reduce((result, { path, to }) => writeSetting(result, path, to), text);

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
  const now = { text: before, settings: scheduleSettings(before) };
  const plans = last.message
    .slice(PREFIX.length)
    .split(", ")
    .map((pair) => {
      const [load = "", schedule = ""] = pair.split("/");
      const target = find(listing, now, { load, schedule });
      return { ...target, to: readSetting(prior, target.path) };
    });
  // Don't trust a commit subject to authorize a whole-file restore. Only the
  // exact output of replaying the named schedules' changes may be reversed.
  const replayed = batch(
    prior,
    plans.map(({ path, from }) => ({ path, to: from })),
  );
  if (replayed !== before) {
    throw conflict();
  }
  return { plans, text: prior, message: `Undo ${last.message}` };
}

function changes(listing: LoadList, edits: CalendarEdit[], before: string, now: Date) {
  const file = { text: before, settings: scheduleSettings(before) };
  const plans = edits.map((edit) => planned(find(listing, file, edit), edit, now));
  checkDailyAudits(plans, before, now);
  const text = batch(before, plans);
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
  check(result.plans);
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
  return plans.every((plan) => {
    const { load, schedule, timing, from, to } = plan;
    const current = loads
      .find((item) => item.name === load.name && item.location === load.location)
      ?.schedules.find((s) => s.name === schedule.name);
    // A switch may change independently outside Dipper. Never roll back
    // a verified clock because someone switched its schedule.
    if (current === undefined) {
      return false;
    }
    const { cron, zone, value } = clockOf(current);
    return (
      zone === timing.zone &&
      isDeepStrictEqual(value, (restore ? from : to).calendar) &&
      (restore ? cron === timing.cron : fits(cron, plan))
    );
  });
}
