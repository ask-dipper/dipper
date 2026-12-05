// Renaming a cube (concept/metrics.md#renaming-a-cube): its name changes in the model and
// everywhere the client repo names one of its members, Cube runs it under the new name first,
// every file changes in one commit as the person, and what Dipper keeps outside the repo follows.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { cubesIn, findCube, readModel, runnableMemberOf, type Located } from "../model/model.ts";
import { allMembersOf, renameCubeInSql, textUsesCube, type CubeTarget } from "../model/refs.ts";
import { applyRename, type Renamed, type RenamePlan } from "../metrics/rename-plan.ts";
import type { Rewritten } from "../metrics/rename-stores.ts";
import { filesNaming } from "../metrics/uses.ts";
import { renameViewSources } from "../metrics/view-rename.ts";
import { draftedOn } from "./remove.ts";
import { CUBE_YAML_DRAFTS } from "./stored.ts";
import {
  renameCubeIn,
  renameCubeInModel,
  renameCubeInViewSql,
  type CubeRename,
} from "./rename-text.ts";

async function isTargetTaken(
  context: Context,
  model: readonly Located[],
  to: string,
): Promise<boolean> {
  if (model.some(({ cube }) => cube.name === to)) {
    return true;
  }
  const [drafts, yamlDrafts] = await Promise.all([
    context.draftStores?.cube?.list(),
    CUBE_YAML_DRAFTS.store(context)?.list(),
  ]);
  return [...(drafts ?? []), ...(yamlDrafts ?? [])].some(({ name }) => name === to);
}

/** Throws unless the new name is free and nothing is drafted on the cube. */
async function mustBeFree(context: Context, model: readonly Located[], rename: CubeRename) {
  const { from, to } = rename;
  if (from === to) {
    throw new CommandError("invalid_input", `${from} already has that name.`);
  }
  if (await isTargetTaken(context, model, to)) {
    throw new CommandError(
      "conflict",
      `The model already has a cube named ${to}, or a draft of one. Pick another name.`,
    );
  }
  const drafted = await draftedOn(context, from);
  if (drafted.length > 0) {
    throw new CommandError(
      "conflict",
      `${from} has ${drafted.join(", ")}. Publish or discard ${drafted.length === 1 ? "it" : "them"} first, since a draft is kept by the cube's name.`,
    );
  }
}

/** The model's files as renamed, the cube's own first, without those the rename leaves alone. */
function modelFiles(model: readonly Located[], home: string, rename: CubeRename): Rewritten[] {
  const texts = new Map(model.map(({ file, text }) => [file, text]));
  return [...texts]
    .map(([file, before]) => ({ file, before, text: renameCubeInModel(before, rename) }))
    .filter(({ file, before, text }) => file === home || text !== before)
    .toSorted((a, b) => Number(b.file === home) - Number(a.file === home));
}

async function planRename(context: Context, from: string, to: string): Promise<RenamePlan> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, from);
  const members = allMembersOf(model, home.cube);
  const rename: CubeRename = {
    from,
    to,
    cube: home.cube,
    ...(members === undefined ? {} : { members }),
  };
  await mustBeFree(context, model, rename);
  const [own, ...rest] = modelFiles(model, home.file, rename);
  if (own === undefined) {
    throw new CommandError("invalid_file", `No file holds the cube ${from}.`);
  }
  const renamed = cubesIn(home.file, own.text).find(({ cube }) => cube.name === to);
  if (renamed === undefined) {
    throw new CommandError("invalid_file", `${home.file} couldn't be rewritten with ${to}.`);
  }
  const target: CubeTarget = members === undefined ? { cube: from } : { cube: from, members };
  const naming = await filesNaming(context.repoDir, (text) => textUsesCube(text, target));
  const others = naming.map(({ file, text }) => ({
    file,
    before: text,
    text: renameCubeIn(text, rename),
  }));
  const views = await renameViewSources(context.repoDir, { cube: from, to }, (text) =>
    renameCubeInViewSql(text, rename),
  );
  return {
    noun: "cube",
    was: from,
    name: to,
    title: home.cube.title ?? from,
    files: [own, ...rest, ...views, ...others],
    check: runnableMemberOf(renamed.cube),
    swap: (text) => renameCubeIn(text, rename),
    swapSql: (sql, sqlContext) => renameCubeInSql(sql, target, to, sqlContext),
    metrics: (home.cube.measures ?? []).map(({ name }) => [`${from}.${name}`, `${to}.${name}`]),
  };
}

export async function renameCube(context: Context, from: string, to: string): Promise<Renamed> {
  return applyRename(context, async () => planRename(context, from, to));
}
