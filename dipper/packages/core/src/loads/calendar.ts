// The same optional calendar lives on a refresh, a daily audit, or a weekly audit.
// Dipper Connectors publishes the shape once under client_yaml.calendar in contract.json.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

import { CommandError } from "../errors.ts";

const strict = { additionalProperties: false };
const Day = Type.Integer({ minimum: 1, maximum: 7 });
const CLOCK = "^([01][0-9]|2[0-3]):[0-5][0-9]$";
const Time = Type.String({ pattern: CLOCK });
const Name = Type.String({ pattern: "^[a-zA-Z0-9_]+$" });

export const CalendarWindow = Type.Object(
  {
    start: Time,
    end: Type.Optional(
      Type.Union([Time, Type.Literal("24:00")], {
        description: "Exclusive end; split an overnight window at midnight.",
      }),
    ),
    everyMinutes: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: 1440,
        description: "Omit for one start. Otherwise repeat from start to end (default midnight).",
      }),
    ),
    weekdays: Type.Optional(
      Type.Array(Day, {
        minItems: 1,
        maxItems: 7,
        uniqueItems: true,
        description: "Monday is 1, Sunday is 7. Omit for every day.",
      }),
    ),
    monthDay: Type.Optional(
      Type.Union([Type.Integer({ minimum: 1, maximum: 31 }), Type.Literal("firstWeekday")], {
        description: "Instead of weekdays. Skip months without that date.",
      }),
    ),
    enabled: Type.Optional(
      Type.Boolean({ description: "False keeps the window but stops its starts." }),
    ),
  },
  strict,
);
export type CalendarWindow = Static<typeof CalendarWindow>;

export const Calendar = Type.Object(
  {
    rules: Type.Optional(
      Type.Array(CalendarWindow, {
        maxItems: 32,
        description:
          "All windows. Coincident starts run once. Use [] to remove all refresh starts. An audit needs at least one enabled window.",
      }),
    ),
    zone: Type.Optional(
      Type.String({
        minLength: 1,
        description: "IANA time zone. Defaults to the client's reporting time zone.",
      }),
    ),
    except: Type.Optional(
      Type.Array(Type.String({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }), {
        minItems: 1,
        maxItems: 366,
        description: "Local dates to skip, YYYY-MM-DD.",
      }),
    ),
    pauseUntil: Type.Optional(
      Type.String({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$" }),
    ),
    after: Type.Optional(
      Type.Array(Name, {
        minItems: 1,
        maxItems: 32,
        uniqueItems: true,
        description:
          "Instead of rules, run once per local day after these loads have all succeeded that day.",
      }),
    ),
    offsetMinutes: Type.Optional(
      Type.Integer({
        minimum: -10080,
        maximum: 10080,
        description: "Move the windows by this many minutes, including across midnight.",
      }),
    ),
  },
  strict,
);
export type Calendar = Static<typeof Calendar>;

// An empty value means the original cron and reporting time zone still apply.
export const CalendarTiming = Type.Object(
  { cron: Type.String(), zone: Type.String(), value: Calendar },
  strict,
);
export type CalendarTiming = Static<typeof CalendarTiming>;

/** A temporary pause must not hide the preset controls after it ends. */
export function hasCustomTiming(calendar: Calendar | undefined, now: number): boolean {
  if (!calendar) {
    return false;
  }
  const { pauseUntil, ...settings } = calendar;
  return (
    Object.keys(settings).length > 0 || (pauseUntil !== undefined && Date.parse(pauseUntil) > now)
  );
}

/** Whether steps of this many minutes stay evenly spaced from one hour to the next. */
const fillsHour = (step: number): boolean => step > 0 && step < 60 && 60 % step === 0;

/** Invert just the fixed presets the toolkit emits, never an arbitrary cron. */
export function baseWindow(cron: string): CalendarWindow {
  const parts = /^(\d+)(?:-59\/(\d+))? (\*|\d+) \* \* (\*|0)$/u.exec(cron);
  const [, at = "", step, hour, day] = parts ?? [];
  if (!parts || (step !== undefined && !fillsHour(Number(step)))) {
    throw new CommandError(
      "invalid_input",
      "This schedule has no editable base time. Check the schedule in load.list.",
    );
  }
  const start = `${hour === "*" ? "00" : String(hour).padStart(2, "0")}:${at.padStart(2, "0")}`;
  if (hour === "*") {
    return { start, everyMinutes: Number(step ?? 60) };
  }
  return day === "0" ? { start, weekdays: [7] } : { start };
}

const Target = { load: Name, schedule: Name };
const At = Type.String({
  pattern: CLOCK,
  description:
    "The time of day a daily or weekly refresh, or an audit, starts: HH:MM in the schedule's timeZone. Convert a time given in another zone first, and say so.",
});
/** The regular timing, which a calendar replaces: how often, and at what time of day. */
const Preset = Type.Union([
  Type.Object(
    {
      ...Target,
      cadence: Type.String({
        description:
          "How often it runs: one of the schedule's cadence.allowed. Faster than daily removes its time of day. Daily or weekly removes the daily audit's settings.",
      }),
      at: Type.Optional(At),
    },
    strict,
  ),
  Type.Object({ ...Target, at: At }, strict),
]);
export type PresetEdit = Static<typeof Preset>;
const Edit = Type.Union([
  Preset,
  Type.Object({ ...Target, calendar: Calendar }, strict),
  Type.Object(
    { ...Target, shiftMinutes: Type.Integer({ minimum: -10080, maximum: 10080 }) },
    strict,
  ),
  Type.Object(
    {
      ...Target,
      pauseUntil: Type.String({
        description:
          "A local YYYY-MM-DDTHH:mm in each schedule’s zone or an ISO time with a UTC offset.",
      }),
    },
    strict,
  ),
  Type.Object({ ...Target, skipNext: Type.Literal(true) }, strict),
  Type.Object({ ...Target, resume: Type.Literal(true) }, strict),
  Type.Object(
    {
      ...Target,
      reset: Type.Literal(true, {
        description: "Remove the custom rules and return to the underlying frequency and time.",
      }),
    },
    strict,
  ),
]);
export type CalendarEdit = Static<typeof Edit>;
const Changes = Type.Array(Edit, { minItems: 1 });
const Undo = Type.String({
  pattern: "^(latest|[0-9a-f]{40})$",
  description: "Undo the last applied batch if client.yaml still matches it.",
});
export const CalendarRequest = Type.Union([
  Type.Object({ changes: Changes }, strict),
  Type.Object({ undo: Undo }, strict),
]);
export type CalendarRequest = Static<typeof CalendarRequest>;
const Version = Type.String({
  description: "The exact version from load.schedule.preview for this request.",
});
export const ApplyCalendar = Type.Union([
  Type.Object({ changes: Changes, version: Version }, strict),
  Type.Object({ undo: Undo, version: Version }, strict),
]);

const Presets = Type.Object({ changes: Type.Array(Preset) });

/** The changes of a request that only sets how often or when schedules run, or none for any other. */
export function presetChanges(request: unknown): readonly PresetEdit[] {
  return Value.Check(Presets, request) ? request.changes : [];
}

export const CalendarPreview = Type.Object({
  version: Version,
  changes: Type.Array(
    Type.Object({
      load: Name,
      schedule: Name,
      title: Type.String(),
      on: Type.Boolean(),
      before: Type.String(),
      after: Type.String(),
      zone: Type.String(),
      next: Type.Array(Type.String()),
      warnings: Type.Array(Type.String()),
    }),
  ),
});
export type CalendarPreview = Static<typeof CalendarPreview>;

export const CalendarApplied = Type.Object({
  changed: Type.Array(Name),
  commit: Type.Optional(Type.String()),
});
