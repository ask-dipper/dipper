import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { modelFiles, modelYaml, readModel, VIEWS_DIR } from "../model/model.ts";
import { checkRead } from "../parse.ts";
import { perFile } from "../repo/live-files.ts";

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

/** Each managed view one file defines, with every cube on its paths. */
const managedViewsIn = perFile((entry): { name: string; sources: string[] }[] => {
  const checked = checkRead(ViewFile, modelYaml(entry), {});
  if ("problems" in checked) {
    return [];
  }
  return (checked.value.views ?? []).flatMap((view) =>
    Value.Check(View, view)
      ? [
          {
            name: view.name,
            sources: [...new Set(view.cubes.flatMap(({ join_path }) => join_path.split(".")))],
          },
        ]
      : [],
  );
});

/** Read the current source cubes' metadata for each requested view, including the intermediate hops. */
export async function viewCoverageMeta(
  repoDir: string,
  names: readonly string[],
): Promise<Map<string, CubeCoverageMeta[]>> {
  const paths = new Map(
    (await modelFiles(repoDir, VIEWS_DIR))
      .flatMap(managedViewsIn)
      .filter(({ name }) => names.includes(name))
      .map(({ name, sources }) => [name, sources]),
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
      sources.map((cube) => ({ name: cube, meta: meta.get(cube) })),
    ]),
  );
}
