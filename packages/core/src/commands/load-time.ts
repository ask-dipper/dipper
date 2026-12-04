// load.time.set: the time of day a daily or weekly load's schedule runs, where client.yaml sets
// it (concept/data-stack.md#changing-when-a-load-runs). Dipper writes the one value, commits
// client.yaml as the person, and has Dagster load it again until the schedule shows the new time.
// If Dagster refuses the change, Dipper puts the old file back and checks it with a second reload.
import Type, { type Static } from "typebox";
import { scheduleInWords } from "../schedule/words.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadSchedule } from "../loads/runner.ts";
import {
  cadenceIn,
  hasSetting,
  timeIn,
  withoutScheduleBlock,
  withoutTime,
  withTime,
} from "../loads/client-yaml.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import { readClientYaml } from "../loads/current.ts";
import { loadsOf, namedSchedule } from "../loads/guard.ts";
import { loadShown } from "../loads/shown.ts";
import { TIMED_CADENCES, type TimeChange, TimeSet } from "../loads/time.ts";

const TimeInput = Type.Object(
  {
    load: Type.String({ description: "The load's name, as load.list gives it." }),
    schedule: Type.String({
      description:
        "The schedule's name, as load.list gives it. Its cadence.timeSetting or timeSetting must be set.",
    }),
    at: Type.String({
      pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
      description:
        "The time of day it should start, HH:MM on the 24-hour clock, such as 00:00 for midnight, in the schedule's timeZone from load.list. Convert a time the person gives in another zone first, and say so.",
    }),
  },
  { additionalProperties: false },
);

type TimeInput = Static<typeof TimeInput>;

/** The schedule's cron line with the minute and hour of a time of day. */
export function cronAt(cron: string, at: string): string {
  const [hour = "0", minute = "0"] = at.split(":");
  const rest = cron.trim().split(/\s+/u).slice(2).join(" ");
  return `${String(Number(minute))} ${String(Number(hour))} ${rest}`;
}

/** The schedule, by name among the load's, when client.yaml sets its time of day. */
async function timedSchedule(context: Context, input: TimeInput) {
  const { found, named } = await namedSchedule(context, input);
  if (named.cadence !== undefined && named.cadence.timeSetting !== undefined) {
    return {
      found,
      named,
      audit: false,
      settings: { cadence: named.cadence.setting, time: named.cadence.timeSetting },
    };
  }
  if (named.cadence === undefined && named.timeSetting !== undefined) {
    const matched = /^(.+\.schedule)\.audits\.(?:daily|weekly)\.at$/u.exec(named.timeSetting);
    const parentCadence =
      matched?.[1] !== undefined
        ? `${matched[1]}.refresh`
        : (found.schedules.find((each) => each.cadence !== undefined)?.cadence?.setting ??
          named.timeSetting);
    return {
      found,
      named,
      audit: true,
      settings: { cadence: parentCadence, time: named.timeSetting },
    };
  }
  throw new CommandError(
    "invalid_input",
    `${input.schedule} runs at times Pipelines sets, so its time of day can't change here.`,
  );
}

/** What the change would be, refused before anything is written when it can't be made. */
async function planned(context: Context, input: TimeInput) {
  const { found, named, audit, settings } = await timedSchedule(context, input);
  const text = await readClientYaml(context);
  const cadence = cadenceIn(text, settings.cadence);
  if (cadence === undefined) {
    throw new CommandError(
      "not_found",
      `client.yaml in the client repo doesn't set ${settings.cadence}.`,
    );
  }
  if (!audit && !TIMED_CADENCES.includes(cadence)) {
    throw new CommandError(
      "invalid_input",
      `${input.load} runs ${cadence.replaceAll("_", " ")}, which has no time of day. Only a daily or weekly schedule takes one: load.cadence.set changes how often it runs.`,
    );
  }
  const from = timeIn(text, settings.time);
  const cron = cronAt(named.cron, input.at);
  const change: TimeChange = {
    setting: settings.time,
    ...(from === undefined ? {} : { from }),
    to: input.at,
    before: named.when,
    after: scheduleInWords(cron),
    ...(named.timeZone === undefined ? {} : { timeZone: named.timeZone }),
  };
  return { found, named, settings, cron, change };
}

/** The schedule's cron line in the loads Dagster lists, or undefined while it is missing. */
function cronIn(loads: readonly Load[], load: string, schedule: string): string | undefined {
  return loads.find((each) => each.name === load)?.schedules.find((each) => each.name === schedule)
    ?.cron;
}

interface Changing {
  readonly load: Load;
  readonly schedule: LoadSchedule;
  readonly settings: { readonly cadence: string; readonly time: string };
  readonly cron: string;
}

/** Writes the time, then checks that Dagster's cron line has become the one it gives. */
async function applied(context: Context, changing: Changing, change: TimeChange) {
  const { load, schedule, settings, cron } = changing;
  const { location, name } = load;
  const current = (loads: readonly Load[]) => cronIn(loads, name, schedule.name);
  const putBack = (now: string | undefined) =>
    change.from === undefined
      ? withoutTime(now, settings.time)
      : withTime(now, settings, change.from);
  await changeLoadConfiguration(
    context,
    (before) => {
      const hadOwn = hasSetting(before, settings.cadence);
      return {
        text: withTime(before, settings, change.to),
        message: `Run ${name} at ${change.to}`,
        result: {
          undo: (now) => (!hadOwn ? withoutScheduleBlock(now, settings.cadence) : putBack(now)),
          message: `Put back ${name} at ${change.from ?? "the time Pipelines picks"}`,
          reload: async (runner) =>
            runner.reload(
              { location, settled: (loads) => current(loads) === schedule.cron },
              context.signal,
            ),
          restored: `Dipper put back ${change.from ?? "the time Pipelines picks"} in client.yaml.`,
        },
      };
    },
    async (runner) => {
      const outcome = await runner.reload(
        { location, settled: (loads) => current(loads) === cron },
        context.signal,
      );
      return outcome.ok ? { result: undefined } : outcome;
    },
    `Dagster couldn't load ${name} at ${change.to}`,
  );
}

export const loadTimeSet = defineCommand({
  name: "load.time.set",
  description:
    "Changes the time of day a daily or weekly load's schedule starts, for developers: commits client.yaml as you, then has Dagster load it again. Only a schedule whose cadence in load.list has a timeSetting and runs daily or weekly; load.cadence.set changes how often. The time is in the schedule's timeZone. A per-tab load inherits the connection schedule until it has its own. Changing this tab leaves the other tabs alone. Whether the schedule is on stays as it was. Returns the change and the load as it now stands.",
  input: TimeInput,
  output: TimeSet,
  effects: "write",
  mcp: false,
  role: "developer",
  run: async (input, context) => {
    const { found, named, settings, cron, change } = await planned(context, input);
    if (change.from === change.to) {
      return { result: { change, load: await loadShown(context, found) } };
    }
    await applied(context, { load: found, schedule: named, settings, cron }, change);
    const now =
      (await loadsOf(context).list(context.signal)).find((each) => each.name === input.load) ??
      found;
    return { result: { change, load: await loadShown(context, now) } };
  },
});
