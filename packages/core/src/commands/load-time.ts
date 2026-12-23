// load.time.set: the time of day a daily or weekly load's schedule runs, where client.yaml sets
// it (concept/data-stack.md#changing-when-a-load-runs). Dipper writes the one value, commits
// client.yaml as the person, and has Dagster load it again until the schedule shows the new time.
// If Dagster refuses the change, Dipper puts the old file back and checks it with a second reload.
import { defineCommand } from "../command.ts";
import { TimeInput, TimeSet } from "../loads/time.ts";
import { setTime } from "../loads/set-time.ts";

export const loadTimeSet = defineCommand({
  name: "load.time.set",
  description:
    "Changes the time of day a daily or weekly load's schedule starts, for developers: commits client.yaml as you, then has Dagster load it again. Only a schedule whose cadence in load.list has a timeSetting and runs daily or weekly; load.cadence.set changes how often. The time is in the schedule's timeZone. A per-tab load inherits the connection schedule until it has its own. Changing this tab leaves the other tabs alone. Whether the schedule is on stays as it was. Returns the change and the load as it now stands.",
  input: TimeInput,
  output: TimeSet,
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async (input, context) => ({ result: await setTime(context, input) }),
});
