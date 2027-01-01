// load.list, load.start, and load.schedule: the loads Dagster marks as safe to start by hand,
// starting one, and switching its schedules (concept/data-stack.md#loading). Dipper names no job
// itself: it lists what Dagster offers.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { mustChangeNamed } from "../loads/connection-allows.ts";
import { LoadList, LoadStarted, SettingValue, SwitchedLoad } from "../loads/runner.ts";
import { actor, loadListing, loadsOf, namedLoad } from "../loads/guard.ts";
import { loadShown } from "../loads/shown.ts";
import { withWaiting } from "../loads/waiting.ts";
import { withWriteLock } from "../repo/lock.ts";

export const loadList = defineCommand({
  name: "load.list",
  description:
    "Lists the loads that can be started: each one's name, what it does, the settings a run may be given, and how its last run went. A load brings one source's data into the warehouse, and names the dataset its rows land in where Dagster says.",
  guidance:
    "Use for which loads there are, their schedules and settings, and how each last ran. Report failedLocations alongside the available loads. A calendar on a schedule means load.schedule.preview can change its timing. Without a calendar, use only the advertised controls. A schedule with switchable false can't be changed from Dipper: say so and don't offer it. Report each schedule from its own lastRun. A newer refresh, manual run or history load cannot clear a failed audit. Never use it for what is running or queued now: that is run.list.",
  input: NOTHING,
  output: LoadList,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({
    result: await loadListing(context),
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
  mcp: "analyst",
  starts: "run",
  role: "developer",
  run: async ({ load, settings = {}, schedule }, context) => {
    if (schedule !== undefined && Object.keys(settings).length > 0) {
      throw new CommandError(
        "invalid_input",
        "Give settings or a schedule, not both: a schedule's run brings its own settings.",
      );
    }
    await namedLoad(context, load);
    const tags = actor(context);
    const run = await loadsOf(context).start({ load, settings, tags, schedule }, context.signal);
    // A queue lookup is optional. Once Dagster has accepted the launch, always return its ID.
    return { result: { run: await withWaiting(context, run).catch(() => run) } };
  },
});

export const loadSchedule = defineCommand({
  name: "load.schedule",
  description:
    "Switches one of a load's schedules on or off, for developers. A schedule that is on starts the load on its own at the times load.list gives; off, it never does. Changes only whether it runs, not when. Other switches stay as they are. An audit waits while its refresh is off. Switching off does not cancel a run already in progress. Refused for a schedule load.list marks switchable false. Returns the load as it now stands.",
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
  mcp: "analyst",
  role: "developer",
  run: async (change, context) => {
    const runner = loadsOf(context);
    const load = await withWriteLock(
      context.repoDir,
      async () => {
        mustChangeNamed(await namedLoad(context, change.load), change.schedule);
        return runner.switchSchedule(change, context.signal);
      },
      { signal: context.signal },
    );
    return { result: { load: await loadShown(context, load) } };
  },
});
