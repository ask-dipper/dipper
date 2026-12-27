// What client.yaml says of one schedule: how often it runs, its time of day and its calendar.
// Paths come from Dagster, never from the chat. Only a refresh or audit beneath a source or pipe
// may be edited.
import { isDeepStrictEqual } from "node:util";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { sourceBlock } from "../toolkit/client-yaml.ts";
import { Calendar } from "./calendar.ts";
import { isTimed } from "./cadence.ts";
import {
  withoutAuditSlot,
  withScheduleValue,
  type ScheduleFile,
  type ScheduleSettings,
} from "./client-yaml.ts";
import type { LoadSchedule } from "./runner.ts";

const PATH =
  /^((?:sources|pipes)\.[a-z0-9_]+(?:\.[a-z0-9_]+(?:\.tables\.[a-z0-9_]+)?)?\.schedule)(?:\.audits\.(daily|weekly))?\.(refresh|at)$/u;

/** A tag describes the clock, but only a matching local schedule permits an edit. */
export function calendarPath(
  job: string,
  schedule: LoadSchedule,
  settings: ScheduleSettings,
): string | undefined {
  const setting = settings.writable(job, schedule.cadence?.setting ?? schedule.timeSetting ?? "");
  const base = PATH.exec(setting)?.[1];
  if (base === undefined || settings.cadence(`${base}.refresh`) === undefined) {
    return undefined;
  }
  return setting.replace(/\.(refresh|at)$/u, ".calendar");
}

/** Each schedule's settings together, so an edit, its undo and its check all speak of one thing. */
export interface ScheduleSetting {
  /** Unset for an audit, whose interval is fixed. */
  readonly cadence: string | undefined;
  /** Unset, Dipper Connectors picks the time. */
  readonly at: string | undefined;
  readonly calendar: Calendar;
}

function schedulePath(path: string): string {
  return path.replace(/(?:\.audits\.(daily|weekly))?\.calendar$/u, "");
}

export const dailyAuditPath = (path: string): string =>
  `${schedulePath(path)}.audits.daily.calendar`;

const beside = (path: string, field: string): string => path.replace(/calendar$/u, field);

function inherited(path: string): string {
  return path.replace(/\.tables\.[a-z0-9_]+\.schedule/u, ".schedule");
}

/** The settings that apply at a calendar's path. A tab without a schedule has its connection's. */
export function readSetting({ doc }: ScheduleFile, path: string): ScheduleSetting {
  const effective = doc.hasIn(schedulePath(path).split(".")) ? path : inherited(path);
  const calendar = sourceBlock(doc, effective.split(".")) ?? {};
  if (!Value.Check(Calendar, calendar)) {
    throw new CommandError("invalid_input", `Invalid calendar at ${path}.`);
  }
  const textAt = (field: string) => {
    const value: unknown = doc.getIn(beside(effective, field).split("."));
    return typeof value === "string" ? value : undefined;
  };
  return {
    cadence: path.includes(".audits.") ? undefined : textAt("refresh"),
    at: textAt("at"),
    calendar,
  };
}

function withOwnSchedule(file: ScheduleFile, base: string): ScheduleFile {
  const { doc } = file;
  if (doc.hasIn(base.split("."))) {
    return file;
  }
  const from = inherited(base);
  const original = sourceBlock(doc, from.split("."));
  if (original === undefined || original === null || from === base) {
    throw new CommandError("not_found", `client.yaml has no ${base}.`);
  }
  return withScheduleValue(file, base, original);
}

/** Writes one field, first adding the audit it belongs to where client.yaml doesn't have it. */
function withField(file: ScheduleFile, setting: string, value: unknown): ScheduleFile {
  const [, base, slot, field] =
    /^(.+)\.audits\.(daily|weekly)\.(at|calendar)$/u.exec(setting) ?? [];
  if (value === undefined || base === undefined || slot === undefined || field === undefined) {
    return withScheduleValue(file, setting, value);
  }
  const { doc } = file;
  const audits = `${base}.audits`;
  if (!doc.hasIn(audits.split("."))) {
    return withScheduleValue(file, audits, { [slot]: { [field]: value } });
  }
  return doc.hasIn([...audits.split("."), slot])
    ? withScheduleValue(file, setting, value)
    : withScheduleValue(file, `${audits}.${slot}`, { [field]: value });
}

/** Changes only the settings that differ. A daily or weekly refresh can't have a daily audit. */
export function writeSetting(
  file: ScheduleFile,
  path: string,
  next: ScheduleSetting,
): ScheduleFile {
  const now = readSetting(file, path);
  if (isDeepStrictEqual(now, next)) {
    return file;
  }
  const base = schedulePath(path);
  let result = withOwnSchedule(file, base);
  if (next.cadence !== undefined && next.cadence !== now.cadence) {
    result = withScheduleValue(result, `${base}.refresh`, next.cadence);
    result = isTimed(next.cadence) ? withoutAuditSlot(result, base, "daily") : result;
  }
  if (next.at !== now.at) {
    result = withField(result, beside(path, "at"), next.at);
  }
  if (!isDeepStrictEqual(next.calendar, now.calendar)) {
    const calendar = Object.keys(next.calendar).length > 0 ? next.calendar : undefined;
    result = withField(result, path, calendar);
  }
  return result;
}
