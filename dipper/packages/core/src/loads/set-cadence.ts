// load.cadence.preview and load.cadence.set: how often a load's schedule runs, where client.yaml
// sets that (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes the one value,
// commits client.yaml as the person, and has Dagster load it again. If Dagster refuses the change,
// Dipper restores the old cadence and checks it with a second reload.
import type { Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadSchedule } from "./runner.ts";
import type { CadenceChange, CadenceInput, CadenceSet } from "./cadence.ts";
import { cadenceAdvice, cadenceInWords } from "./cadence.ts";
import {
  notSet,
  scheduleSettings,
  type ScheduleSettings,
  withCadence,
  withOwnSchedule,
  withoutAuditSlot,
  withoutTime,
  withScheduleValue,
  withTime,
} from "./client-yaml.ts";
import { hasCustomTiming } from "./calendar.ts";
import { readCalendar } from "./calendar-file.ts";
import { changeSchedule, savedSchedule } from "./change-schedule.ts";
import { loadShown } from "./shown.ts";
import { namedSchedule } from "./guard.ts";
import { TIMED_CADENCES } from "./time.ts";

/** The schedule, by name among the load's, when client.yaml sets its cadence. */
async function timedSchedule(context: Context, { load, schedule }: CadenceInput) {
  const { found, named, current } = await namedSchedule(context, { load, schedule });
  if (named.cadence === undefined) {
    throw new CommandError(
      "invalid_input",
      `${schedule} runs at times Dipper Connectors sets, so its cadence can't change here.`,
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
interface Dropped {
  readonly settings: { readonly cadence: string; readonly time: string };
  readonly at: string | undefined;
  readonly remove: (text: string | undefined) => string | undefined;
}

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
      : {
          settings: { cadence: setting, time: timeSetting },
          at,
          remove: (text) => withoutTime(text, timeSetting),
        };
  }
  const schedulePath = setting.replace(/\.refresh$/u, "");
  const auditAt = `${schedulePath}.audits.daily.at`;
  const remove = (text: string | undefined) => withoutAuditSlot(text, schedulePath, "daily");
  if (remove(current.text) === current.text || current.text === undefined) {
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
    settings: { cadence: setting, time: auditAt },
    at: current.time(auditAt),
    remove,
  };
}

/** The file with a schedule to change. A tab's copy leaves out its connection's time of day. */
function owned(text: string, setting: string): string {
  const own = withOwnSchedule(text, setting);
  return own === text
    ? text
    : withScheduleValue(own, setting.replace(/refresh$/u, "at"), undefined);
}

/** What the change would be, refused before anything is written when it can't be made. */
async function planned(context: Context, input: CadenceInput) {
  const { found, named, cadence, current } = await timedSchedule(context, input);
  const { setting, allowed } = cadence;
  if (!allowed.includes(input.cadence)) {
    throw new CommandError(
      "invalid_input",
      `${input.load} can run ${cadenceInWords(allowed[0] ?? "").toLowerCase()} at the fastest. Its schedule takes ${allowed.join(", ")}.`,
    );
  }
  const from = current.cadence(setting);
  if (from === undefined || current.text === undefined) {
    throw notSet(setting);
  }
  const inWords = `${cadenceInWords(from)} to ${cadenceInWords(input.cadence).toLowerCase()}`;
  const { origin } = found;
  const recommended = allowed.find((value) => cadenceAdvice(allowed, value) === "recommended");
  const change: CadenceChange = {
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
  // The cadence it already has writes nothing.
  const text = input.cadence === from ? current.text : owned(current.text, setting);
  return {
    found,
    named,
    before: current.text,
    text,
    change,
    dropped: droppedTime(scheduleSettings(text), cadence, input.cadence, context.now()),
  };
}

export async function previewCadence(
  context: Context,
  input: CadenceInput,
): Promise<CadenceChange> {
  return (await planned(context, input)).change;
}

export async function setCadence(
  context: Context,
  input: CadenceInput,
): Promise<Static<typeof CadenceSet>> {
  const plan = await planned(context, input);
  const { text, change, dropped } = plan;
  if (change.from === change.to) {
    const active = await savedSchedule(context, plan, { kind: "cadence" });
    return { change, load: await loadShown(context, active) };
  }
  const { setting, from, to } = change;
  const listed = await changeSchedule(context, plan, {
    kind: "cadence",
    cadenceSetting: setting,
    write: () => withCadence(dropped === undefined ? text : dropped.remove(text), setting, to),
    undo: (now) => {
      const cadence = withCadence(now, setting, from);
      return dropped?.at === undefined ? cadence : withTime(cadence, dropped.settings, dropped.at);
    },
  });
  return { change, load: await loadShown(context, listed) };
}
