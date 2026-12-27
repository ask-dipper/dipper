import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { Meta } from "../cube/client.ts";
import { cubesByName, modelFiles, modelYaml, VIEWS_DIR, type Located } from "../model/model.ts";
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

// The model files supply the paths. Cube's /meta identifies the views the person can see.
const ManagedView = Type.Object({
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

async function viewPaths(
  { repoDir, modelEdits }: Context,
  names: ReadonlySet<string>,
): Promise<Map<string, string[]>> {
  if (names.size === 0) {
    return new Map();
  }
  return new Map(
    (await modelFiles(repoDir, VIEWS_DIR, modelEdits))
      .flatMap(managedViewsIn)
      .filter(({ name }) => names.has(name))
      .map(({ name, sources }) => [name, sources]),
  );
}

/** Replace managed views with their input cubes, including intermediate hops, in query order. */
export async function coverageInputs(
  context: Context,
  cubes: readonly (Meta["cubes"][number] | undefined)[],
  model: () => Promise<readonly Located[] | undefined>,
): Promise<CubeCoverageMeta[]> {
  const views = new Set(
    cubes.flatMap((cube) => (Value.Check(ManagedView, cube) ? [cube.name] : [])),
  );
  const paths = await viewPaths(context, views);
  const byName = paths.size === 0 ? undefined : cubesByName((await model()) ?? []);
  return cubes.flatMap<CubeCoverageMeta>((cube) => {
    if (cube === undefined || !views.has(cube.name)) {
      return [{ name: cube?.name, meta: cube?.meta }];
    }
    const sources = paths.get(cube.name);
    return sources === undefined
      ? [{ name: cube.name, meta: undefined }]
      : sources.map((name) => ({ name, meta: byName?.get(name)?.meta }));
  });
}
