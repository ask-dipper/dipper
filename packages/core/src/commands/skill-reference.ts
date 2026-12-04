// skill.reference (concept/plugins.md#fitted-to-the-client): a plugin's standard dbt models and
// cubes, fitted to this client, each at the path it goes in the client repo. The plugin's steps
// draft them with the usual dbt and cube commands, so this only reads.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { renderCubes, renderDbt, referenceOf } from "../skills/reference.ts";
import { referenceTarget } from "../skills/reference-target.ts";
import { FOR_AUTHORS, ONLY } from "./model-drafts.ts";
import { SkillName } from "./skills.ts";

const File = Type.Object({
  path: Type.String({ description: "Where the file goes in the client repo." }),
  text: Type.String(),
});

export const skillReference = defineCommand({
  name: "skill.reference",
  description: `Gives a plugin's standard dbt models and cubes, fitted to this client: how its models name cleaned tables, where its marts are, and its warehouse's SQL. Each file comes with the path it goes at in the client repo. Draft them with dbt.draft and cube.draft, or compare them with the client's copies. ${ONLY}`,
  input: Type.Object(
    {
      name: SkillName,
      marts: Type.Optional(
        Type.String({
          minLength: 1,
          description:
            "Where the client's marts are, as a cube names a table, such as lake.marts. Only where no cube reads a dbt model yet.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ dbt: Type.Array(File), cubes: Type.Array(File) }),
  effects: "read",
  ...FOR_AUTHORS,
  run: async ({ name, marts }, context) => {
    const reference = await referenceOf(name);
    if (reference === undefined) {
      throw new CommandError("not_found", `The ${name} skill has no reference files.`);
    }
    const target = await referenceTarget(context, reference, marts);
    return {
      result: {
        dbt: renderDbt(reference, target),
        cubes: renderCubes(reference, target.marts),
      },
    };
  },
});
