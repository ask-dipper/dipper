// Removing a cube (concept/metrics.md#removing-a-cube): only while nothing uses it. The file loses
// the cube, or goes with it when it holds no other, Cube runs the model without it first, and the
// change is committed as the person.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { findCube, readModel, type Located } from "../model/model.ts";
import { draftedOn } from "../model/open-drafts.ts";
import { writeChecked } from "../model/publish.ts";
import { modelUses } from "../model-uses.ts";
import { dropCube } from "../model/write.ts";

/** What a removal tells whoever made it. */
export const RemovedCube = Type.Object({
  name: Type.String({ description: "The cube's name in queries." }),
  title: Type.String(),
  file: Type.String({ description: "The cube file in the client repo that held it." }),
});
export type RemovedCube = Static<typeof RemovedCube>;

/** The other cubes that join the cube or extend it. */
function builtOn(model: readonly Located[], name: string): string[] {
  return model.flatMap(({ cube }) => [
    ...((cube.joins ?? []).some((join) => join.name === name)
      ? [`the cube ${cube.name}, which joins it`]
      : []),
    ...(cube.extends === name ? [`the cube ${cube.name}, which extends it`] : []),
  ]);
}

/** A query of something another cube has, for Cube to run, when the model has any. */
function checkOf(model: readonly Located[], name: string): CubeQuery | undefined {
  for (const { cube } of model) {
    const [measure] = cube.measures ?? [];
    if (cube.name !== name && measure !== undefined) {
      return { measures: [`${cube.name}.${measure.name}`], limit: 1 };
    }
  }
  return undefined;
}

/** A removal worked out and not yet made. */
interface Removal extends RemovedCube {
  /** The file's text without the cube, or undefined when the file goes with it. */
  readonly text: string | undefined;
  readonly check: CubeQuery | undefined;
}

async function planRemoval(context: Context, name: string): Promise<Removal> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, name);
  const uses = [
    ...(await modelUses(context, model).cube(name)),
    ...builtOn(model, name),
    ...(await draftedOn(context, name)),
  ];
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `${name} is used by ${uses.join(", ")}. A cube can be removed only while nothing uses it, so nothing that reads it breaks. Take it out of those first.`,
    );
  }
  return {
    name,
    title: home.cube.title ?? name,
    file: home.file,
    text: dropCube(home.text, name),
    check: checkOf(model, name),
  };
}

/**
 * Takes a cube out of the model and commits the change as the person. Cube runs the model
 * without it first, from a draft the live model never holds, so a model Cube can't read is never
 * written.
 */
export async function removeCube(context: Context, name: string): Promise<RemovedCube> {
  return writeChecked(context, {
    done: "removed",
    plan: async () => ({ ...(await planRemoval(context, name)), draftText: "cubes: []\n" }),
    check: ({ check }) =>
      check === undefined ? undefined : { what: `the model without ${name}`, query: check },
    conflict: ({ file }) =>
      `${file} changed while Cube was checking it, so nothing was removed. Try again.`,
    commit: ({ file, title }) => ({
      message: `Remove cube "${title}"`,
      result: { name, title, file },
    }),
  });
}
