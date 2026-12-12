// load.cadence.preview and load.cadence.set: how often a load's schedule runs, where client.yaml
// sets that (concept/data-stack.md#changing-how-often-a-load-runs). Dipper changes the one value,
// commits client.yaml as the person, and has Dagster load it again. If Dagster refuses the change,
// Dipper restores the old cadence and checks it with a second reload.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CadenceChange, CadenceSet } from "../loads/cadence.ts";
import { previewCadence, setCadence } from "../loads/set-cadence.ts";

const CadenceInput = Type.Object(
  {
    load: Type.String({ description: "The load's name, as load.list gives it." }),
    schedule: Type.String({
      description: "The schedule's name, as load.list gives it. Its cadence must be set.",
    }),
    cadence: Type.String({
      description: "How often it should run: one of the schedule's cadence.allowed, such as daily.",
    }),
  },
  { additionalProperties: false },
);

export const loadCadencePreview = defineCommand({
  name: "load.cadence.preview",
  description:
    "Shows how a change to how often a load's schedule runs would look, for developers, before load.cadence.set makes it: the cadence now and after, in words, and every cadence the schedule may take. For library sources, name the recommended cadence and warn that runs can overlap when canOverlap is true before asking for confirmation. Changes nothing.",
  input: CadenceInput,
  output: CadenceChange,
  effects: "read",
  mcp: "developer",
  role: "developer",
  run: async (input, context) => ({ result: await previewCadence(context, input) }),
});

export const loadCadenceSet = defineCommand({
  name: "load.cadence.set",
  description:
    "Changes how often a load's schedule runs, for developers: commits client.yaml as you, then has Dagster load it again. First use load.cadence.preview and warn about overlapping runs before confirmation if canOverlap is true. Only a schedule with a cadence in load.list, and only a cadence it allows. A cadence faster than daily takes out the time of day load.time.set gave it, and enables newly added audit schedules when the refresh schedule is already on. Moving to daily or weekly drops any daily audit time override. A per-tab load inherits the connection schedule until it has its own. Changing this tab leaves the other tabs alone. Whether the schedule is on stays as it was. Returns the change and the load as it now stands.",
  input: CadenceInput,
  output: CadenceSet,
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async (input, context) => ({ result: await setCadence(context, input) }),
});
