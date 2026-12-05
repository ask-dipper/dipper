// Removing a cube (concept/metrics.md#removing-a-cube): only while nothing uses it. The file loses
// the cube, or goes with it when it holds no other, Cube runs the model without it first, and the
// change is committed as the person.
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import type { Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { findCube, readModel, type Located } from "../model/model.ts";
import { runInCube } from "../model/publish.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "../metrics/stored.ts";
import { usesOfCube } from "../metrics/uses.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import { dropCube } from "../model/write.ts";
import { changeRepoFile } from "../repo/change.ts";
import { AUDIENCE_DRAFTS, CUBE_YAML_DRAFTS } from "./stored.ts";

/** What a removal tells whoever made it. */
export interface RemovedCube {
  readonly name: string;
  readonly title: string;
  readonly file: string;
}

/** The other cubes that join the cube or extend it. */
function builtOn(model: readonly Located[], name: string): string[] {
  return model.flatMap(({ cube }) => [
    ...((cube.joins ?? []).some((join) => join.name === name)
      ? [`the cube ${cube.name}, which joins it`]
      : []),
    ...(cube.extends === name ? [`the cube ${cube.name}, which extends it`] : []),
  ]);
}

/** The names of the kind's drafts that would add to the cube or change one of its members. */
async function draftsIn<D extends { readonly cube: string }>(
  context: Context,
  drafts: Drafts<D>,
  cube: string,
): Promise<string[]> {
  const kept = (await drafts.store(context)?.list()) ?? [];
  return kept.filter(({ definition }) => definition.cube === cube).map(({ name }) => name);
}

/** The drafts on the cube, which would have nothing to publish to. */
export async function draftedOn(context: Context, cube: string): Promise<string[]> {
  const [metrics, segments, dimensions, audiences, yamls] = await Promise.all([
    draftsIn(context, METRIC_DRAFTS, cube),
    draftsIn(context, SEGMENT_DRAFTS, cube),
    draftsIn(context, DIMENSION_DRAFTS, cube),
    draftsIn(context, AUDIENCE_DRAFTS, cube),
    draftsIn(context, CUBE_YAML_DRAFTS, cube),
  ]);
  return [
    ...metrics.map((name) => `the draft of the metric ${name}`),
    ...segments.map((name) => `the draft of the segment ${name}`),
    ...dimensions.map((name) => `the draft of the dimension ${name}`),
    ...audiences.map(() => "the draft of who sees it"),
    ...yamls.map(() => "the cube YAML draft"),
  ];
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
    ...(await usesOfCube(context, model, name)),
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
  const planned = await planRemoval(context, name);
  const { check, file } = planned;
  await refuseBrokenViews(context.repoDir, new Map([[file, planned.text]]));
  if (check !== undefined) {
    // A draft can't take a file away, so one left with no cube holds an empty list of them.
    const draft = { file, text: planned.text ?? "cubes: []\n" };
    await withCubeDraft(context, draft, async (cube) =>
      runInCube(context, cube, {
        what: `the model without ${name}`,
        query: check,
        done: "removed",
      }),
    );
  }
  return changeRepoFile(context, file, async () => {
    // Planned again from the file the lock holds, which must be the one Cube ran.
    const again = await planRemoval(context, name);
    if (again.text !== planned.text) {
      throw new CommandError(
        "conflict",
        `${file} changed while Cube was checking it, so nothing was removed. Try again.`,
      );
    }
    return {
      text: again.text,
      message: `Remove cube "${again.title}"`,
      result: { name, title: again.title, file },
    };
  });
}
