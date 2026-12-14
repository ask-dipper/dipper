// load.time.set: the time of day a daily or weekly load's schedule runs, where client.yaml sets
// it (concept/data-stack.md#changing-when-a-load-runs). Dipper writes the one value, commits
// client.yaml as the person, and has Dagster load it again until the schedule shows the new time.
// If Dagster refuses the change, Dipper puts the old file back and checks it with a second reload.
import type { Static } from "typebox";
import { scheduleInWords } from "../schedule/words.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { scheduleSettings, withoutTime, withTime } from "./client-yaml.ts";
import { changeSchedule } from "./change-schedule.ts";
import { readClientYaml } from "./current.ts";
import { namedSchedule, requirePreset } from "./guard.ts";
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
  requirePreset(named, context.now());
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
  const current = scheduleSettings(await readClientYaml(context));
  const cadence = current.cadence(settings.cadence);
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
  const from = current.time(settings.time);
  const cron = cronAt(named.cron, input.at);
  const change: TimeChange = {
    setting: settings.time,
    ...(from === undefined ? {} : { from }),
    to: input.at,
    before: named.when,
    after: scheduleInWords(cron),
    ...(named.timeZone === undefined ? {} : { timeZone: named.timeZone }),
  };
  return { found, named, before: current.text, settings, cron, change };
}

export async function setTime(context: Context, input: TimeInput): Promise<Static<typeof TimeSet>> {
  const plan = await planned(context, input);
  const { found, settings, cron, change } = plan;
  if (change.from === change.to) {
    return { change, load: await loadShown(context, found) };
  }
  const updated = await changeSchedule(context, plan, {
    kind: "time",
    cadenceSetting: settings.cadence,
    cron,
    write: (before) => withTime(before, settings, change.to),
    undo: (now) =>
      change.from === undefined
        ? withoutTime(now, settings.time)
        : withTime(now, settings, change.from),
  });
  return { change, load: await loadShown(context, updated) };
}
