// A load's schedules as Dipper shows them, from Dagster's listing (concept/data-stack.md#schedules).
// Pipelines defines the schedules; Dipper reads them, switches them on and off, and finds where
// client.yaml sets a schedule's cadence and time of day.
import Type, { type Static } from "typebox";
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

/** One of a job's schedules in Dipper's words. */
export function scheduleOf(schedule: DagsterSchedule, job: string): LoadSchedule {
  const next = nextTickOf(schedule);
  const cadence = cadenceOf(schedule);
  const role = roleOf(schedule);
  const timeSetting = cadence === undefined ? tagValue(schedule.tags, TIME_SETTING) : undefined;
  const { executionTimezone: zone, description } = schedule;
  return {
    name: schedule.name,
    title: scheduleTitle(schedule.name, job),
    ...(typeof description === "string" ? { description } : {}),
    ...(role === undefined ? {} : { role }),
    when: scheduleInWords(schedule.cronSchedule),
    cron: schedule.cronSchedule,
    ...(typeof zone === "string" ? { timeZone: zone } : {}),
    on: isOn(schedule),
    ...(next === undefined ? {} : { nextRunAt: instant(next) }),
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
export function nextRunOf(schedules: readonly DagsterSchedule[]): string | undefined {
  const ticks = schedules.flatMap((schedule) => nextTickOf(schedule) ?? []);
  return ticks.length === 0 ? undefined : instant(Math.min(...ticks));
}
