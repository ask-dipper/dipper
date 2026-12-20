import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { modelFiles, readModel, VIEWS_DIR } from "../model/model.ts";
import { checkYaml } from "../parse.ts";

const Name = "[A-Za-z_][A-Za-z0-9_]*";
const Managed = Type.Object({ made_in_dipper: Type.Literal(true) });
const View = Type.Object({
  name: Type.String(),
  meta: Managed,
  cubes: Type.Array(
    Type.Object({ join_path: Type.String({ pattern: `^${Name}(\\.${Name})*$` }) }),
    { minItems: 1 },
  ),
});
const ViewFile = Type.Object({ views: Type.Optional(Type.Array(Type.Unknown())) });

// The published YAML supplies the paths. Cube's /meta identifies the views the person can see.
export const ManagedView = Type.Object({
  name: Type.String(),
  type: Type.Literal("view"),
  meta: Managed,
});

export interface CubeCoverageMeta {
  readonly name: string | undefined;
  readonly meta: unknown;
}

/** Read the current source cubes' metadata for each requested view, including the intermediate hops. */
export async function viewCoverageMeta(
  repoDir: string,
  names: readonly string[],
): Promise<Map<string, CubeCoverageMeta[]>> {
  const paths = new Map(
    (await modelFiles(repoDir, VIEWS_DIR)).flatMap(({ text }) => {
      const checked = checkYaml(ViewFile, text, {});
      if ("problems" in checked) {
        return [];
      }
      return (checked.value.views ?? []).flatMap((view): [string, Set<string>][] =>
        Value.Check(View, view) && names.includes(view.name)
          ? [[view.name, new Set(view.cubes.flatMap(({ join_path }) => join_path.split(".")))]]
          : [],
      );
    }),
  );
  if (paths.size === 0) {
    return new Map();
  }
  const cubes = await readModel(repoDir).catch((error: unknown) => {
    if (error instanceof CommandError && error.code === "invalid_file") {
      return [];
    }
    throw error;
  });
  const meta = new Map(cubes.map(({ cube }) => [cube.name, cube.meta]));
  return new Map(
    [...paths].map(([name, sources]) => [
      name,
      [...sources].map((cube) => ({ name: cube, meta: meta.get(cube) })),
    ]),
  );
}
