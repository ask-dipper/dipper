// cube.get: reads any YAML cube's raw file text, metadata, open draft state, and workspace uses.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { CubeReadResult, getCube } from "../cubes/get.ts";
import { MODEL_NAME } from "../metrics/names.ts";
import { FOR_AUTHORS, ONLY } from "./model-drafts.ts";

const CubeName = Type.String({
  pattern: MODEL_NAME,
  description: "The cube's name in queries, such as orders.",
});

export const cubeGet: Command = defineCommand({
  name: "cube.get",
  description: `Returns a cube's raw YAML file, repo path, dbt mart (when known), open cube.yaml draft status, and what uses it. ${ONLY} Read it before editing a cube with cube.yaml.draft. Returns readOnly true for Dipper-managed calendar and coverage cubes, and not_found for cubes written in JavaScript.`,
  input: Type.Object({ cube: CubeName }, { additionalProperties: false }),
  output: CubeReadResult,
  effects: "read",
  ...FOR_AUTHORS,
  run: async ({ cube }, context) => ({ result: await getCube(context, cube) }),
});
