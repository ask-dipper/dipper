// load.cadence.preview and load.cadence.set: how often a load's schedule runs, where client.yaml
// sets that (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes the one value,
// commits client.yaml as the person, and has Dagster load it again. If Dagster refuses the change,
// Dipper restores the old cadence and checks it with a second reload.
import type { Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadSchedule } from "./runner.ts";
import type { CadenceChange, CadenceSet } from "./cadence.ts";
import { withOrigin } from "./origin.ts";
import { cadenceAdvice, cadenceInWords } from "./cadence.ts";
import {
  type ScheduleSettings,
  withCadence,
  withoutAuditSlot,
  withoutTime,
  withTime,
} from "./client-yaml.ts";
import { hasCustomTiming } from "./calendar.ts";
import { readCalendar } from "./calendar-file.ts";
import { changeSchedule } from "./change-schedule.ts";
import { loadShown } from "./shown.ts";
import { runsAt } from "../sources/schedule-observation.ts";
import { findLoad, loadsOf, namedSchedule } from "./guard.ts";
import { TIMED_CADENCES } from "./time.ts";

interface CadenceInput {
  readonly load: string;
  readonly schedule: string;
  readonly cadence: string;
}
type CadenceChange = Static<typeof CadenceChange>;

/** The schedule, by name among the load's, when client.yaml sets its cadence. */
async function timedSchedule(context: Context, { load, schedule }: CadenceInput) {
  const { found, named, current } = await namedSchedule(context, { load, schedule });
  if (named.cadence === undefined) {
    throw new CommandError(
      "invalid_input",
      `${schedule} runs at times Pipelines sets, so its cadence can't change here.`,
    );
  }
  const { setting, timeSetting } = named.cadence;
  const cadence = {
    ...named.cadence,
    setting: current.writable(load, setting),
    ...(timeSetting === undefined ? {} : { timeSetting: current.writable(load, timeSetting) }),
  };
  return { found, named, cadence, current };
}

/** A time of day or audit slot client.yaml gives a schedule that becomes invalid at the new cadence. */
type Dropped =
  | {
      readonly kind: "time";
      readonly settings: { readonly cadence: string; readonly time: string };
      readonly at: string;
    }
  | {
      readonly kind: "audit";
      readonly schedulePath: string;
      readonly settings: { readonly cadence: string; readonly time: string };
      readonly at: string | undefined;
    };

/** The time of day or daily audit override to remove when changing to ``to``. */
function droppedTime(
  current: ScheduleSettings,
  { setting, timeSetting }: NonNullable<LoadSchedule["cadence"]>,
  to: string,
  now: Date,
): Dropped | undefined {
  if (!TIMED_CADENCES.includes(to)) {
    const at = current.time(timeSetting);
    return timeSetting === undefined || at === undefined
      ? undefined
      : { kind: "time", settings: { cadence: setting, time: timeSetting }, at };
  }
  const schedulePath = setting.replace(/\.refresh$/u, "");
  const auditAt = `${schedulePath}.audits.daily.at`;
  const at = current.time(auditAt);
  const removed = withoutAuditSlot(current.text, schedulePath, "daily");
  if (removed === current.text || current.text === undefined) {
    return undefined;
  }
  const calendar = readCalendar(current.text, `${schedulePath}.audits.daily.calendar`);
  if (hasCustomTiming(calendar, now.getTime())) {
    throw new CommandError(
      "invalid_input",
      "This preset removes the daily audit and its custom settings. Use load.schedule.preview to change the refresh timing alone, or reset the daily audit calendar first.",
    );
  }
  return {
    kind: "audit",
    schedulePath,
    settings: { cadence: setting, time: auditAt },
    at,
  };
}

/** What the change would be, refused before anything is written when it can't be made. */
async function planned(
  context: Context,
  input: CadenceInput,
): Promise<{
  readonly found: Load;
  readonly named: LoadSchedule;
  readonly before: string | undefined;
  readonly change: CadenceChange;
  readonly dropped: Dropped | undefined;
}> {
  const { found, named, cadence, current } = await timedSchedule(context, input);
  const { setting, allowed } = cadence;
  if (!allowed.includes(input.cadence)) {
    throw new CommandError(
      "invalid_input",
      `${input.load} can run ${cadenceInWords(allowed[0] ?? "").toLowerCase()} at the fastest. Its schedule takes ${allowed.join(", ")}.`,
    );
  }
  const from = current.cadence(setting);
  if (from === undefined) {
    throw new CommandError("not_found", `client.yaml in the client repo doesn't set ${setting}.`);
  }
  const inWords = `${cadenceInWords(from)} to ${cadenceInWords(input.cadence).toLowerCase()}`;
  const { origin } = await withOrigin(context, found);
  const recommended = allowed.find((value) => cadenceAdvice(allowed, value) === "recommended");
  const change = {
    setting,
    from,
    to: input.cadence,
    inWords,
    allowed,
    ...(origin === "library" && recommended !== undefined
      ? {
          recommended,
          canOverlap: cadenceAdvice(allowed, input.cadence) === "can_overlap",
        }
      : {}),
  };
  return {
    found,
    named,
    before: current.text,
    change,
    dropped: droppedTime(current, cadence, input.cadence, context.now()),
  };
}

export async function previewCadence(
  context: Context,
  input: CadenceInput,
): Promise<CadenceChange> {
  return (await planned(context, input)).change;
}

/** A previous write may have committed the setting but lost the reload. */
async function retryReload(context: Context, found: Load, schedule: string, cadence: string) {
  const runner = loadsOf(context);
  const outcome = await runner.reload(
    {
      location: found.location,
      only: found.name,
      settled: (loads) =>
        loads
          .find((load) => load.name === found.name)
          ?.schedules.some(
            (each) =>
              each.name === schedule &&
              !hasCustomTiming(each.calendar?.value, context.now().getTime()) &&
              runsAt(cadence, each.cron),
          ) === true,
    },
    context.signal,
  );
  if (!outcome.ok) {
    throw new CommandError(
      "upstream",
      `Dagster couldn't load ${found.name} at ${cadence}. ${outcome.reason}`,
    );
  }
  return outcome.load ?? (await findLoad(runner, found.name, context.signal)) ?? found;
}

export async function setCadence(
  context: Context,
  input: CadenceInput,
): Promise<Static<typeof CadenceSet>> {
  const plan = await planned(context, input);
  const { found, named, change, dropped } = plan;
  if (change.from === change.to) {
    const active = runsAt(change.to, named.cron)
      ? found
      : await retryReload(context, found, named.name, change.to);
    return { change, load: await loadShown(context, active) };
  }
  const { setting, from, to } = change;
  const listed = await changeSchedule(context, plan, {
    kind: "cadence",
    cadenceSetting: setting,
    write: (before, hasOwn) => {
      const cleaned =
        dropped === undefined || !hasOwn
          ? before
          : dropped.kind === "time"
            ? withoutTime(before, dropped.settings.time)
            : withoutAuditSlot(before, dropped.schedulePath, "daily");
      return withCadence(cleaned, setting, to);
    },
    undo: (now) => {
      const cadence = withCadence(now, setting, from);
      return dropped?.at === undefined ? cadence : withTime(cadence, dropped.settings, dropped.at);
    },
  });
  return { change, load: await loadShown(context, listed) };
}
