// A load's schedules as Dipper shows them, from Dagster's listing (concept/data-stack.md#schedules).
// Pipelines defines the schedules; Dipper reads them, switches them on and off, and finds where
// client.yaml sets a schedule's cadence and time of day.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { baseWindow, CalendarTiming } from "../loads/calendar.ts";
import { calendarWords } from "../loads/calendar-words.ts";
import { possibleStarts, validateCalendar } from "../loads/calendar-times.ts";
import { CommandError } from "../errors.ts";
import { scheduleInWords } from "../schedule/words.ts";
import type { LoadSchedule } from "../loads/runner.ts";
import { scheduleTitle, sensorTitle } from "../loads/titles.ts";
import { instant, recentOf, Run } from "./job-runs.ts";

/** The tags Dagster puts on a job, a run, or a schedule. */
export const Tags = Type.Array(Type.Object({ key: Type.String(), value: Type.String() }));

/** A schedule as Dagster lists it. It reports a next tick whether or not it is running. */
export const Schedule = Type.Object({
  name: Type.String(),
  cronSchedule: Type.String(),
  executionTimezone: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  tags: Type.Optional(Tags),
  scheduleState: Type.Object({
    id: Type.String(),
    status: Type.String(),
    hasStartPermission: Type.Boolean(),
    hasStopPermission: Type.Boolean(),
    runs: Type.Optional(Type.Array(Run)),
  }),
  futureTicks: Type.Object({ results: Type.Array(Type.Object({ timestamp: Type.Number() })) }),
});

type DagsterSchedule = Static<typeof Schedule>;

/** A sensor as Dagster lists it under the job it starts. */
export const Sensor = Type.Object({
  name: Type.String(),
  sensorState: Type.Object({ status: Type.String() }),
});

const isOn = (schedule: DagsterSchedule): boolean => schedule.scheduleState.status === "RUNNING";

/** One switch goes both ways, so a connection that may only start or only stop it may not switch it. */
const isSwitchable = ({ scheduleState: state }: DagsterSchedule): boolean =>
  state.hasStartPermission && state.hasStopPermission;

/** When the schedule next starts its job, while it is on. */
function nextTickOf(schedule: DagsterSchedule): number | undefined {
  if (!isOn(schedule)) {
    return undefined;
  }
  const ticks = schedule.futureTicks.results.map((tick) => tick.timestamp);
  return ticks.length === 0 ? undefined : Math.min(...ticks);
}

/**
 * The tags Pipelines puts on a schedule whose cadence client.yaml sets: the setting's path, the
 * cadences its lane allows, fastest first, and where its time of day goes
 * (docs/dagster-conventions.md#schedules).
 */
const SETTING = "analytics/cadence-setting";
const CADENCES = "analytics/cadences";
const TIME_SETTING = "analytics/time-setting";
const ROLE = "analytics/schedule-role";

function tagValue(tags: DagsterSchedule["tags"] = [], key: string): string | undefined {
  return tags.find((tag) => tag.key === key)?.value;
}

function roleOf({ tags }: DagsterSchedule): LoadSchedule["role"] {
  const role = tagValue(tags, ROLE);
  return role === "refresh" || role === "daily_audit" || role === "weekly_audit" ? role : undefined;
}

/** Where client.yaml sets the schedule's cadence, and what it may be, when it sets it. */
function cadenceOf({ tags }: DagsterSchedule): LoadSchedule["cadence"] {
  const setting = tagValue(tags, SETTING);
  const allowed = tagValue(tags, CADENCES)?.split(" ").filter(Boolean);
  const timeSetting = tagValue(tags, TIME_SETTING);
  if (setting === undefined || allowed === undefined || allowed.length === 0) {
    return undefined;
  }
  return { setting, allowed, ...(timeSetting === undefined ? {} : { timeSetting }) };
}

/** Only a schedule advertising the calendar contract can be edited. */
function timingOf(schedule: DagsterSchedule): CalendarTiming | undefined {
  const raw = tagValue(schedule.tags, "analytics/calendar");
  if (raw === undefined) {
    return undefined;
  }
  try {
    const data: unknown =
      raw === "{}"
        ? { cron: schedule.cronSchedule, zone: schedule.executionTimezone ?? "UTC", value: {} }
        : JSON.parse(raw);
    if (!Value.Check(CalendarTiming, data)) {
      return undefined;
    }
    baseWindow(data.cron);
    validateCalendar({ zone: data.zone, ...data.value }, 1);
    return data;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

function timesOf(schedule: DagsterSchedule) {
  const calendar = timingOf(schedule);
  if (calendar && Object.keys(calendar.value).length > 0) {
    const now = new Date();
    const next = isOn(schedule) ? possibleStarts(calendar, now, 1)[0] : undefined;
    return {
      calendar,
      // A hold or exception can split Dagster's ticks across two half-years.
      // Preset editors still need the single, underlying cron.
      cron: calendar.value.rules || calendar.value.after ? schedule.cronSchedule : calendar.cron,
      when: calendarWords(calendar, now),
      ...(next === undefined ? {} : { nextRunAt: next }),
    };
  }
  const next = nextTickOf(schedule);
  return {
    ...(calendar ? { calendar } : {}),
    cron: schedule.cronSchedule,
    when: scheduleInWords(schedule.cronSchedule),
    ...(next === undefined ? {} : { nextRunAt: instant(next) }),
  };
}

/** One of a job's schedules in Dipper's words. */
export function scheduleOf(schedule: DagsterSchedule, job: string): LoadSchedule {
  const cadence = cadenceOf(schedule);
  const role = roleOf(schedule);
  const timeSetting = cadence === undefined ? tagValue(schedule.tags, TIME_SETTING) : undefined;
  const { executionTimezone: zone, description } = schedule;
  return {
    name: schedule.name,
    title: scheduleTitle(schedule.name, job),
    ...(typeof description === "string" ? { description } : {}),
    ...(role === undefined ? {} : { role }),
    ...timesOf(schedule),
    ...(typeof zone === "string" ? { timeZone: zone } : {}),
    on: isOn(schedule),
    ...(isSwitchable(schedule) ? {} : { switchable: false }),
    ...(cadence === undefined ? {} : { cadence }),
    ...(timeSetting === undefined ? {} : { timeSetting }),
    ...recentOf(schedule.scheduleState.runs),
  };
}

/** What starts the job when something else happens, such as a build after loads. */
export function sensorsOf(
  sensors: readonly Static<typeof Sensor>[] = [],
  job: string,
): { name: string; title: string; on: boolean }[] {
  return sensors.map(({ name, sensorState }) => ({
    name,
    title: sensorTitle(name, job),
    on: sensorState.status === "RUNNING",
  }));
}

/** When the job next runs on a schedule: the earliest tick among its schedules that are on. */
export function nextRunOf(schedules: readonly LoadSchedule[]): string | undefined {
  return schedules.flatMap((schedule) => schedule.nextRunAt ?? []).toSorted()[0];
}
