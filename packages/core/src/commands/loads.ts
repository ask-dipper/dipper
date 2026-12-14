// load.list, load.start, and load.schedule: the loads Dagster marks as safe to start by hand,
// starting one, and switching its schedules (concept/data-stack.md#loading). Dipper names no job
// itself: it lists what Dagster offers.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { LoadList, LoadStarted, type Load, SettingValue, SwitchedLoad } from "../loads/runner.ts";
import { loadsOf } from "../loads/guard.ts";
import { listableLoads } from "../loads/listable.ts";
import { loadShown, loadsShown } from "../loads/shown.ts";
import { withWaiting } from "../loads/waiting.ts";

export const loadList = defineCommand({
  name: "load.list",
  description:
    "Lists the loads that can be started: each one's name, what it does, the settings a run may be given, and how its last run went. A load brings one source's data into the lake, and names the dataset its rows land in where Dagster says.",
  guidance:
    "Use for which loads there are, their schedules and settings, and how each last ran. Report each schedule from its own lastRun. A newer refresh, manual run or history load cannot clear a failed audit. Never use it for what is running or queued now: that is run.list.",
  input: NOTHING,
  output: LoadList,
  effects: "read",
  role: "viewer",
  run: async (_input, context) => ({
    result: {
      loads: listableLoads(await loadsShown(context, await loadsOf(context).list(context.signal))),
    },
  }),
});

export const loadStart = defineCommand({
  name: "load.start",
  description:
    "Starts one run of a load, for developers. The run waits its turn behind other runs, and a run that comes back queued says why it waits and behind which runs. With no settings, a load brings its source up to date; load.list names each load's settings, such as a window to read again. A byDay load reads its snapshot tables and catches its days up from the last one loaded. A byDay load that has never loaded its days, or is more than a week behind, refuses and needs load.history.start first. With schedule, it starts the run that schedule would start now, such as a load's nightly catch-up, and takes no settings. Returns the run. run.wait waits for it to end, and load.list then shows how it went.",
  input: Type.Object(
    {
      load: Type.String({ description: "The load's name, as load.list gives it." }),
      settings: Type.Optional(
        Type.Record(Type.String(), SettingValue, {
          description: "Values by setting name, each text, a number, or true or false.",
        }),
      ),
      schedule: Type.Optional(
        Type.String({
          description:
            "One of the load's schedules, as load.list gives it, to start the run it would start now.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: LoadStarted,
  effects: "write",
  starts: "run",
  role: "developer",
  run: async ({ load, settings = {}, schedule }, context) => {
    if (schedule !== undefined && Object.keys(settings).length > 0) {
      throw new CommandError(
        "invalid_input",
        "Give settings or a schedule, not both: a schedule's run brings its own settings.",
      );
    }
    const tags = {
      "dipper/started-by": context.person.email,
      "dipper/surface": context.surface.name,
    };
    const run = await loadsOf(context).start({ load, settings, tags, schedule }, context.signal);
    return { result: { run: await withWaiting(context, run) } };
  },
});

async function syncSiblings(
  context: Context,
  initial: Load,
  change: { readonly load: string; readonly schedule: string; readonly on: boolean },
): Promise<Load> {
  const toggled = initial.schedules.find((each) => each.name === change.schedule);
  if (toggled?.role === undefined) {
    return initial;
  }
  const siblings = initial.schedules.filter(
    (other) => other.name !== toggled.name && other.role !== undefined && other.on !== change.on,
  );
  let current = initial;
  for (const sibling of siblings) {
    current = await loadsOf(context).switchSchedule(
      { load: change.load, schedule: sibling.name, on: change.on },
      context.signal,
    );
  }
  return current;
}

export const loadSchedule = defineCommand({
  name: "load.schedule",
  description:
    "Switches one of a load's schedules on or off, for developers. A schedule that is on starts the load on its own at the times load.list gives; off, it never does. Changes only whether it runs, not when. Paired audit schedules switch with their refresh schedule. Returns the load as it now stands.",
  input: Type.Object(
    {
      load: Type.String({ description: "The load's name, as load.list gives it." }),
      schedule: Type.String({ description: "The schedule's name, as load.list gives it." }),
      on: Type.Boolean({ description: "true switches the schedule on, false switches it off." }),
    },
    { additionalProperties: false },
  ),
  output: SwitchedLoad,
  effects: "write",
  role: "developer",
  run: async (change, context) => {
    const initial = await loadsOf(context).switchSchedule(change, context.signal);
    const load = await syncSiblings(context, initial, change);
    return { result: { load: await loadShown(context, load) } };
  },
});
