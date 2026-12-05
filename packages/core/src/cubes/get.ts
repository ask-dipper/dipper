// One YAML cube as the model holds it: its raw file text, metadata, open YAML draft state, and
// workspace uses. Read by developers and support before editing a cube with cube.yaml.draft.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { usesOfCube } from "../metrics/uses.ts";
import { findCube, readModel } from "../model/model.ts";
import { isCalendar } from "./calendar-file.ts";
import { martNameOf } from "./reads.ts";
import { CUBE_YAML_DRAFTS } from "./stored.ts";

export const COVERAGE_CUBE = "coverage";

export const CubeReadResult = Type.Object({
  name: Type.String({ description: "The cube's name in queries." }),
  title: Type.String({ description: "The name people see." }),
  file: Type.String({ description: "The file in the client repo that holds the cube." }),
  yaml: Type.String({ description: "The file's raw YAML text." }),
  mart: Type.Optional(Type.String({ description: "The dbt mart the cube reads, when known." })),
  readOnly: Type.Boolean({
    description: "True for Dipper-managed calendar and coverage cubes.",
  }),
  openDraft: Type.Optional(
    Type.Object({
      version: Type.Integer(),
      by: Type.String(),
      at: Type.String(),
    }),
  ),
  uses: Type.Array(Type.String(), {
    description: "Apps, hubs, skills, other cubes, alerts, and Home choices that read this cube.",
  }),
  otherCubes: Type.Optional(
    Type.Array(Type.String(), {
      description: "Other cubes defined in the same YAML file, when any.",
    }),
  ),
});
export type CubeRead = Static<typeof CubeReadResult>;

/** Reads one YAML cube from the repo without filtering by access_policy. */
export async function getCube(context: Context, name: string): Promise<CubeRead> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, name);
  const mart = martNameOf(home.cube);
  const readOnly = isCalendar(home.cube) || home.cube.name === COVERAGE_CUBE;
  const [uses, stored] = await Promise.all([
    usesOfCube(context, model, home.cube.name),
    CUBE_YAML_DRAFTS.store(context)?.get(home.cube.name),
  ]);
  const otherCubes = model
    .filter((each) => each.file === home.file && each.cube.name !== home.cube.name)
    .map((each) => each.cube.name);
  const openDraft =
    stored?.draft === undefined
      ? undefined
      : { version: stored.version, by: stored.draft.by, at: stored.draft.at };
  return {
    name: home.cube.name,
    title: home.cube.title ?? home.cube.name,
    file: home.file,
    yaml: home.text,
    ...(mart === undefined ? {} : { mart }),
    readOnly,
    ...(openDraft === undefined ? {} : { openDraft }),
    uses,
    ...(otherCubes.length === 0 ? {} : { otherCubes }),
  };
}
