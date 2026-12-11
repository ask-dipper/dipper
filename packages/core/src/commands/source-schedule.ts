// source.schedule.add: a first schedule for a source client.yaml turns on without one
// (concept/data-stack.md#a-loads-first-schedule). Changing a schedule that exists is
// load.cadence.set, and switching it on is load.schedule.
import Type from "typebox";
import { Value } from "typebox/value";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { checkBlock } from "../sources/client-yaml.ts";
import { sourceBlock } from "../sources/client-yaml.ts";
import { addSchedule } from "../sources/schedule.ts";
import { AddedSchedule, Connection } from "../sources/schemas.ts";
import { placementFor } from "./sources.ts";

export const sourceScheduleAdd = defineCommand({
  name: "source.schedule.add",
  description:
    "Gives a source that is on without a schedule its first one, for developers: adds the schedule to the source's block in client.yaml, checked against the shape Pipelines publishes, commits as you, and has Dagster load it again. The schedule arrives off, until load.schedule switches it on. When every tab has an override, the connection default is saved for future tabs and no current tab changes. Returns what it wrote and the load when a load adopts the schedule.",
  guidance:
    "Use when load.list shows a load with no schedule and the person wants it to run on its own. source.list gives the cadences the source may take. For a schedule that exists, use load.cadence.set.",
  input: Type.Object(
    {
      source: Type.String({ description: "The source's name, as source.list gives it." }),
      connection: Type.Optional(Connection),
      cadence: Type.String({
        description: "How often it should run: one of the source's cadences, such as daily.",
      }),
      start: Type.Optional(
        Type.String({
          description:
            "Where its schedule starts, as an ISO instant, for a source whose schedule takes one. Defaults to now.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: AddedSchedule,
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async (input, context) => {
    const { placement } = await placementFor(context, input.source, input.connection);
    const { preset, label } = placement;
    if (!preset.settings.includes("schedule") || preset.cadences.length === 0) {
      throw new CommandError("invalid_input", `${label} runs by hand, with no schedule.`);
    }
    if (!preset.cadences.includes(input.cadence)) {
      throw new CommandError(
        "invalid_input",
        `${label} can't run ${input.cadence}. Its schedule takes ${preset.cadences.join(", ")}.`,
      );
    }
    const checked = await readClientYaml(context);
    const block = sourceBlock(checked, placement.path);
    if (block === undefined) {
      throw new CommandError(
        "not_found",
        `client.yaml doesn't turn ${label} on: source.add turns it on with its schedule.`,
      );
    }
    const settings = Type.Record(Type.String(), Type.Unknown());
    const before = Value.Check(settings, block) ? block : {};
    if ("schedule" in before) {
      throw new CommandError(
        "conflict",
        `${label} has a schedule already: load.cadence.set changes how often it runs.`,
      );
    }
    const now = context
      .now()
      .toISOString()
      .replace(/\.\d{3}Z$/u, "Z");
    const schedule = {
      ...(preset.schedule.includes("start") ? { start: input.start ?? now } : {}),
      refresh: input.cadence,
    };
    checkBlock(placement, { ...before, schedule });
    return { result: await addSchedule(context, placement, schedule, checked) };
  },
});
