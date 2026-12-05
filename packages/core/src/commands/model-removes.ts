// metric.remove, segment.remove, and cube.remove (concept/metrics.md#changing-or-removing-one,
// #removing-a-cube): take a metric, a segment, or a whole cube out of the model, while nothing
// uses it.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { removeCube } from "../cubes/remove.ts";
import { cubeJoins } from "./cube-joins.ts";
import { removeMember } from "../metrics/remove.ts";
import { MetricName, SegmentName } from "./model-drafts.ts";
import { FOR_AUTHORS } from "./roles.ts";

const Removed = Type.Object({
  name: Type.String({ description: "Its name in queries, such as orders.big_orders." }),
  title: Type.String(),
  file: Type.String({ description: "The cube file in the client repo that held it." }),
});

const describe = (noun: string): string =>
  `Removes a ${noun} from its cube in the model, whether Dipper added it or a person wrote it there, and commits the change as the person. Developers and Dipper's support account only. Only while nothing uses it: it is refused, naming what uses it, when an app, a hub, a skill, an alert, a draft, someone's Home, or another metric does. Cube must run the cube without it first; if it can't, nothing is removed. To change one instead, draft it again under the same name with ${noun}.draft.`;

const metricRemove: Command = defineCommand({
  name: "metric.remove",
  description: describe("metric"),
  input: Type.Object({ metric: MetricName }, { additionalProperties: false }),
  output: Removed,
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ metric }, context) => ({
    result: await removeMember(context, metric, { noun: "metric", list: "measures" }),
  }),
});

const segmentRemove: Command = defineCommand({
  name: "segment.remove",
  description: describe("segment"),
  input: Type.Object({ segment: SegmentName }, { additionalProperties: false }),
  output: Removed,
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ segment }, context) => ({
    result: await removeMember(context, segment, { noun: "segment", list: "segments" }),
  }),
});

const cubeRemove: Command = defineCommand({
  name: "cube.remove",
  description:
    "Removes a whole cube from the model, with every metric, dimension, and segment it holds, whether Dipper added it or a person wrote it, and commits the change as the person. Developers and Dipper's support account only. Only while nothing uses it: it is refused, naming what uses it, when an app, a hub, a skill, an alert, a draft, someone's Home, or another cube's metric or join reads anything of the cube, or a draft would add to it. A file left with no cube goes too. The dbt mart it read stays. Cube must run the rest of the model without it first; if it can't, nothing is removed. Nothing brings a removed cube back but adding it again, so run it only when the person asked for this cube to go.",
  input: Type.Object(
    {
      cube: Type.String({
        pattern: "^[a-z][a-z0-9_]*$",
        description: "The cube's name in queries, such as orders.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    name: Type.String({ description: "The cube's name in queries." }),
    title: Type.String(),
    file: Type.String({ description: "The cube file in the client repo that held it." }),
  }),
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ cube }, context) => ({ result: await removeCube(context, cube) }),
});

/** metric.remove, segment.remove, and cube.remove, and the commands for a cube's joins. */
export const modelRemoves: Command[] = [metricRemove, segmentRemove, cubeRemove, ...cubeJoins];
