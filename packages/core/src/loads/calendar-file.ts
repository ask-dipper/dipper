// Paths come from Dagster, never from the chat. Only a refresh or audit
// beneath a source or pipe may receive a calendar. Check the tag against
// client.yaml before writing; a stale location is not a safe editing base.
import { isDeepStrictEqual } from "node:util";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { parseClientYaml, sourceBlock } from "../sources/client-yaml.ts";
import { Calendar } from "./calendar.ts";
import { withScheduleValue, type ScheduleSettings } from "./client-yaml.ts";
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

function schedulePath(path: string): string {
  return path.replace(/(?:\.audits\.(daily|weekly))?\.calendar$/u, "");
}

function inherited(path: string): string {
  return path.replace(/\.tables\.[a-z0-9_]+\.schedule/u, ".schedule");
}

export function readCalendar(text: string, path: string): Calendar {
  const doc = parseClientYaml(text);
  const base = schedulePath(path);
  const effective = doc.hasIn(base.split(".")) ? path : inherited(path);
  const raw = sourceBlock(doc, effective.split(".")) ?? {};
  if (!Value.Check(Calendar, raw)) {
    throw new CommandError("invalid_input", `Invalid calendar at ${path}.`);
  }
  return raw;
}

function withOwnSchedule(text: string, base: string): string {
  const doc = parseClientYaml(text);
  if (doc.hasIn(base.split("."))) {
    return text;
  }
  const from = inherited(base);
  const original = sourceBlock(doc, from.split("."));
  if (original === undefined || original === null || from === base) {
    throw new CommandError("not_found", `client.yaml has no ${base}.`);
  }
  return withScheduleValue(text, base, original);
}

function writeAudit(text: string, base: string, slot: string, value: Calendar): string {
  const doc = parseClientYaml(text);
  const audits = `${base}.audits`;
  const path = `${audits}.${slot}`;
  if (!doc.hasIn(audits.split("."))) {
    return withScheduleValue(text, audits, { [slot]: { calendar: value } });
  }
  if (!doc.hasIn(path.split("."))) {
    return withScheduleValue(text, path, { calendar: value });
  }
  return withScheduleValue(text, `${path}.calendar`, value);
}

export function writeCalendar(
  text: string,
  path: string,
  previous: Calendar,
  value: Calendar,
): string {
  if (!isDeepStrictEqual(readCalendar(text, path), previous)) {
    throw new CommandError(
      "conflict",
      `Dagster and client.yaml disagree about ${path}. Reload the schedules before editing.`,
    );
  }
  if (isDeepStrictEqual(previous, value)) {
    return text;
  }
  const base = schedulePath(path);
  const owned = withOwnSchedule(text, base);
  if (!Object.keys(value).length) {
    return withScheduleValue(owned, path, undefined);
  }
  const slot = /\.audits\.(daily|weekly)\.calendar$/u.exec(path)?.[1];
  return slot === undefined
    ? withScheduleValue(owned, path, value)
    : writeAudit(owned, base, slot, value);
}
