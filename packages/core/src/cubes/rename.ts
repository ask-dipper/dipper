// Renaming a cube (concept/metrics.md#renaming-a-cube): its name changes in the model and
// everywhere the client repo names one of its members, Cube runs it under the new name first,
// every file changes in one commit as the person, and what Dipper keeps outside the repo follows.
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  cubesIn,
  findCube,
  membersOf,
  readModel,
  runnableMemberOf,
  type Located,
  type ModelCube,
  type ModelMember,
} from "../model/model.ts";
import {
  allMembersOf,
  renameCubeInSql,
  renameCubeInText,
  textUsesCube,
  type CubeTarget,
} from "../model/refs.ts";
import { applyRename, type Renamed, type RenamePlan } from "../model-rename.ts";
import type { Rewritten } from "../model-uses.ts";
import { applySplices, swap, type Splice } from "../model/write.ts";
import { draftedOn } from "./remove.ts";

/** A cube's name before and after, with the members that are named through it. */
interface CubeRename {
  readonly from: string;
  readonly to: string;
  readonly cube: ModelCube;
  readonly members?: readonly ModelMember[];
}

/** Where one cube of a model file names the cube: as itself, as what it extends, or in a join. */
function namedInCube(cube: YAMLMap, { from, to }: CubeRename): Splice[] {
  const joins = cube.get("joins", true);
  return [
    ...swap(cube.get("name", true), from, to),
    ...swap(cube.get("extends", true), from, to),
    ...(isSeq(joins) ? joins.items : []).flatMap((join) =>
      isMap(join) ? swap(join.get("name", true), from, to) : [],
    ),
  ];
}

/** The splices that put the new name wherever the pattern finds the old one after a brace. */
function braced(text: string, pattern: RegExp, to: string): Splice[] {
  return [...text.matchAll(pattern)].map((match): Splice => ({
    at: match.index,
    drop: match[0].length,
    text: `{${to}`,
  }));
}

/**
 * A model file with the cube renamed: its own name, the joins and `extends` that name it, and
 * every SQL that names it in braces, as {orders} or {orders.count}.
 */
function renameCubeInModel(text: string, rename: CubeRename): string {
  const cubes = parseDocument(text).get("cubes", true);
  const names = (isSeq(cubes) ? cubes.items : []).flatMap((cube) =>
    isMap(cube) ? namedInCube(cube, rename) : [],
  );
  const inSql = braced(text, new RegExp(String.raw`\{${rename.from}(?=[.}])`, "g"), rename.to);
  return applySplices(text, [...names, ...inSql]);
}

/**
 * A view file's SQL with the cube renamed where it names one of the cube's members, as
 * {orders.count}. A bare {orders} stays: in a view that is a field of the view's own.
 */
function renameCubeInViewSql(text: string, { from, to }: CubeRename): string {
  return applySplices(text, braced(text, new RegExp(String.raw`\{${from}(?=\.)`, "g"), to));
}

/** A file outside the model with each of the cube's members under the cube's new name. */
function renameCubeIn(text: string, { from, to, cube, members }: CubeRename): string {
  return renameCubeInText(text, { cube: from, members: members ?? membersOf(cube) }, to);
}

/** Throws unless the new name is free and nothing is drafted on the cube. */
async function mustBeFree(context: Context, model: readonly Located[], rename: CubeRename) {
  const { from, to } = rename;
  if (from === to) {
    throw new CommandError("invalid_input", `${from} already has that name.`);
  }
  const drafts = (await context.draftStores?.cube?.list()) ?? [];
  if (model.some(({ cube }) => cube.name === to) || drafts.some(({ name }) => name === to)) {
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
  return {
    noun: "cube",
    was: from,
    name: to,
    title: home.cube.title ?? from,
    modelFiles: [own, ...rest],
    matches: (text) => textUsesCube(text, target),
    view: { cube: from, to, rest: (text) => renameCubeInViewSql(text, rename) },
    check: runnableMemberOf(renamed.cube),
    swap: (text) => renameCubeIn(text, rename),
    swapSql: (sql, sqlContext) => renameCubeInSql(sql, target, to, sqlContext),
    metrics: (home.cube.measures ?? []).map(({ name }) => [`${from}.${name}`, `${to}.${name}`]),
  };
}

export async function renameCube(context: Context, from: string, to: string): Promise<Renamed> {
  return applyRename(context, async () => planRename(context, from, to));
}
