// load.time.set: the time of day a daily or weekly load's schedule runs, where client.yaml sets
// it (concept/data-stack.md#changing-when-a-load-runs). Dipper writes the one value, commits
// client.yaml as the person, and has Dagster load it again until the schedule shows the new time.
// If Dagster refuses the change, Dipper puts the old file back and checks it with a second reload.
import type { Static } from "typebox";
import { scheduleInWords } from "../schedule/words.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadSchedule } from "./runner.ts";
import {
  cadenceIn,
  hasSetting,
  timeIn,
  withoutScheduleBlock,
  withoutTime,
  withTime,
} from "./client-yaml.ts";
import { changeLoadConfiguration } from "./configuration.ts";
import { readClientYaml } from "./current.ts";
import { cronIn, loadsOf, namedSchedule } from "./guard.ts";
import { loadShown } from "./shown.ts";
import type { TimeSet } from "./time.ts";
import { TIMED_CADENCES, type TimeChange } from "./time.ts";

interface TimeInput {
  readonly load: string;
  readonly schedule: string;
  readonly at: string;
}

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
  return changeLoadConfiguration(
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
              { location, only: name, settled: (loads) => current(loads) === schedule.cron },
              context.signal,
            ),
          restored: `Dipper put back ${change.from ?? "the time Pipelines picks"} in client.yaml.`,
        },
      };
    },
    async (runner) => {
      const outcome = await runner.reload(
        { location, only: name, settled: (loads) => current(loads) === cron },
        context.signal,
      );
      return outcome.ok ? { result: outcome.load } : outcome;
    },
    `Dagster couldn't load ${name} at ${change.to}`,
  );
}

export async function setTime(context: Context, input: TimeInput): Promise<Static<typeof TimeSet>> {
  const { found, named, settings, cron, change } = await planned(context, input);
  if (change.from === change.to) {
    return { change, load: await loadShown(context, found) };
  }
  const verified = await applied(context, { load: found, schedule: named, settings, cron }, change);
  const now =
    verified ??
    (await loadsOf(context).list(context.signal, input.load)).find(
      (each) => each.name === input.load,
    ) ??
    found;
  return { change, load: await loadShown(context, now) };
}
