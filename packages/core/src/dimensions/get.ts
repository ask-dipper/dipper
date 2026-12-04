// One dimension as the model has it (concept/metrics.md#adding-a-dimension): its SQL and type,
// who sees it, and what uses it. What whoever changes a dimension reads first, since a change is
// drafted whole.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { findCube, readModel, type ModelCube, type ModelMember } from "../model/model.ts";
import { usesOf } from "../metrics/uses.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";

const Dated = Type.Object({ date: Type.String() });

export const DimensionDetails = Type.Object({
  name: Type.String({ description: "Its name in queries, such as orders.channel." }),
  title: Type.String(),
  description: Type.Optional(Type.String()),
  sql: Type.Optional(
    Type.String({
      description:
        "The SQL it reads as the cube file has it: a column of the mart, or an expression. Left out for a dimension Cube works out another way.",
    }),
  ),
  type: Type.Optional(Type.String({ description: "string, number, boolean, or time." })),
  pii: Type.Boolean({ description: "Whether it is flagged as customer details." }),
  key: Type.Boolean({
    description: "Whether it is the cube's key, which is changed in the client repo.",
  }),
  date: Type.Boolean({
    description:
      "Whether it is the date the cube's metrics are counted by. A change to its SQL moves the day every metric of the cube counts a row on.",
  }),
  visibleTo: Type.Array(Type.String(), {
    description: "The cube's groups that see it. everyone alone when everyone does.",
  }),
  uses: Type.Array(Type.String(), {
    description: "Everything that uses it: apps, hubs, skills, metrics, drafts, alerts, and Home.",
  }),
  file: Type.String({ description: "The cube file in the client repo that holds it." }),
});

type Details = Static<typeof DimensionDetails>;

/** What the member says of itself, with only the keys it has. */
function saidBy({
  description,
  sql,
  type,
}: ModelMember): Pick<Details, "description" | "sql" | "type"> {
  return {
    ...(description === undefined ? {} : { description }),
    ...(sql === undefined ? {} : { sql }),
    ...(type === undefined ? {} : { type }),
  };
}

/** The cube's groups that see the member. everyone alone when everyone does. */
function seenBy(cube: ModelCube, short: string): string[] {
  const groups = (cube.access_policy ?? [{ group: EVERYONE }])
    .flatMap(({ group }) => group ?? [])
    .filter((group) => sees(cube, group, short));
  return groups.includes(EVERYONE) ? [EVERYONE] : [...new Set(groups)];
}

/** The dimension by its full name, such as orders.channel. Throws not_found when the cube has none. */
export async function getDimension(context: Context, name: string): Promise<Details> {
  const [cubeName = "", short = ""] = name.split(".");
  const model = await readModel(context.repoDir);
  const { cube, file } = findCube(model, cubeName);
  const member = (cube.dimensions ?? []).find((each) => each.name === short);
  if (member === undefined) {
    throw new CommandError("not_found", `${cubeName} has no dimension named ${short}.`);
  }
  return {
    name,
    title: member.title ?? short,
    ...saidBy(member),
    pii: isPersonal(member.meta),
    key: member.primary_key === true,
    date: Value.Check(Dated, cube.meta) && cube.meta.date === short,
    visibleTo: seenBy(cube, short),
    uses: await usesOf(context, model, name),
    file,
  };
}
