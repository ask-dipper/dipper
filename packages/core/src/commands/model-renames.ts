// model.rename (concept/metrics.md#renaming-one, #renaming-a-cube): gives a metric, a segment, a
// dimension, or a cube another name everywhere the client repo names it. Each kind keeps its own
// rename: a member's in metrics/rename.ts, a cube's in cubes/rename.ts.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { renameCube } from "../cubes/rename.ts";
import { CommandError } from "../errors.ts";
import { renameMember, type Kind } from "../metrics/rename.ts";
import { FOR_AUTHORS } from "./model-drafts.ts";

/** The kinds of member renamed by their name in queries, cube.member. */
const MEMBERS: Readonly<Record<string, Kind>> = {
  metric: { noun: "metric", list: "measures" },
  segment: { noun: "segment", list: "segments" },
  dimension: { noun: "dimension", list: "dimensions" },
};

const WORD = "[a-z][a-z0-9_]*";
const MEMBER = new RegExp(`^${WORD}[.]${WORD}$`);
const CUBE = new RegExp(`^${WORD}$`);

const Renamed = Type.Object({
  name: Type.String({
    description: "Its name in queries after, such as orders.cost, or purchases for a cube.",
  }),
  was: Type.String({ description: "Its name in queries before." }),
  title: Type.String(),
  files: Type.Array(Type.String(), {
    description: "Each file in the client repo the rename rewrote, the cube's own first.",
  }),
  also: Type.Array(Type.String(), {
    description:
      "What it renamed outside the repo: drafts of apps and hubs, alerts, and people's Home.",
  }),
});

const DESCRIPTION = [
  "Changes a metric's, segment's, dimension's, or cube's name in queries, without changing the title people see, and commits the change as the person.",
  "It may be one Dipper added or one a person wrote. Developers and Dipper's support account only.",
  "A metric, segment, or dimension changes name in its cube, in the cube's access policy, in the SQL of every metric built from it, and in every app, hub, skill, and setting in the client repo that names it, all in one commit. Its title stays: change that by drafting it again with metric.draft, segment.draft, or dimension.draft. Refused while it has a draft of its own, which is kept by the name.",
  "A cube's metrics, dimensions, and segments are then all asked for under the new name, such as purchases.count for orders.count. The name changes in the cube's file, in the joins and SQL of other cubes that name it, and in every app, hub, skill, and setting in the client repo that names one of its members, all in one commit. Its title and its file's name stay: change the title with cube.change. Refused while a draft would add to the cube or change who sees it.",
  "Drafts of apps and hubs, people's alerts, and the metrics on people's Home that name it are renamed too, and the result lists them. Cube must run it under the new name first; if it can't, nothing changes.",
].join(" ");

/** The name in the input, once it is the shape its kind's names have. */
function nameOf(kind: string, name: string): string {
  const [shape, example] = kind === "cube" ? [CUBE, "orders"] : [MEMBER, "orders.cogs"];
  if (!shape.test(name)) {
    throw new CommandError(
      "invalid_input",
      `${name} isn't a ${kind}'s name in queries, which looks like ${example}.`,
    );
  }
  return name;
}

/** model.rename, which renames a metric, a segment, a dimension, or a cube by its kind. */
export const modelRename: Command = defineCommand({
  name: "model.rename",
  description: DESCRIPTION,
  input: Type.Object(
    {
      kind: Type.Enum(["metric", "segment", "dimension", "cube"], {
        description: "What is renamed.",
      }),
      name: Type.String({
        pattern: `^${WORD}([.]${WORD})?$`,
        description:
          "Its name in queries now: a metric's, segment's, or dimension's with its cube, such as orders.cogs, or a cube's, such as orders.",
      }),
      to: Type.String({
        pattern: CUBE.source,
        maxLength: 60,
        description:
          "Its new name: a member's in its cube, without the cube, such as cost, or a cube's, such as purchases.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Renamed,
  effects: "write",
  ...FOR_AUTHORS,
  example: { kind: "metric", name: "orders.cogs", to: "cost" },
  run: async ({ kind, name, to }, context) => {
    const from = nameOf(kind, name);
    const member = MEMBERS[kind];
    return {
      result:
        member === undefined
          ? await renameCube(context, from, to)
          : await renameMember(context, member, { from, to }),
    };
  },
});
