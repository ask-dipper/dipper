// Renaming a cube (concept/metrics.md#renaming-a-cube): its name changes in the model and
// everywhere the client repo names one of its members, Cube runs it under the new name first,
// every file changes in one commit as the person, and what Dipper keeps outside the repo follows.
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { FACTS_KEY } from "../model/column-facts.ts";
import {
  cubesIn,
  findCube,
  membersOf,
  readModel,
  runnableMemberOf,
  type Located,
} from "../model/model.ts";
import {
  allMembersOf,
  cubeRefs,
  cubesExtended,
  renameInSql,
  renameInText,
  textUses,
} from "../model/refs.ts";
import { applyRename, type Renamed, type RenamePlan } from "../model-rename.ts";
import type { Rewritten } from "../model-uses.ts";
import { applySplices, swap, type Splice } from "../model/write.ts";
import { draftedOn, hasNamedDraft } from "../model/open-drafts.ts";

/** A cube's name before and after. */
interface CubeRename {
  readonly from: string;
  readonly to: string;
}

const mapsIn = (list: unknown): YAMLMap[] =>
  isSeq(list) ? list.items.filter((item) => isMap(item)) : [];

/** Where a metric's meta says it is a copy of one of the cube's metrics. */
function copyOf(metric: YAMLMap, { from, to }: CubeRename): Splice[] {
  const copied = metric.getIn(["meta", "copy_of"], true);
  if (!isScalar(copied) || typeof copied.value !== "string") {
    return [];
  }
  const [cube, name = ""] = copied.value.split(".");
  return cube === from ? swap(copied, copied.value, `${to}.${name}`) : [];
}

/** Where the cube's reviewed columns say one points at the renamed cube (model/column-facts.ts). */
function namedInFacts(cube: YAMLMap, { from, to }: CubeRename): Splice[] {
  return mapsIn(cube.getIn(["meta", FACTS_KEY], true)).flatMap((fact) =>
    swap(fact.getIn(["relates_to", "cube"], true), from, to),
  );
}

/**
 * Where one cube of a model file names the cube: as itself, as what it extends, in a join, in the
 * metric one of its own is a copy of, or in its reviewed columns.
 */
function namedInCube(cube: YAMLMap, rename: CubeRename): Splice[] {
  const { from, to } = rename;
  return [
    ...swap(cube.get("name", true), from, to),
    ...swap(cube.get("extends", true), from, to),
    ...mapsIn(cube.get("joins", true)).flatMap((join) => swap(join.get("name", true), from, to)),
    ...mapsIn(cube.get("measures", true)).flatMap((metric) => copyOf(metric, rename)),
    ...namedInFacts(cube, rename),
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
 * A model file with the cube renamed: its own name, the joins, `extends`, and copies that name it, and
 * every SQL that names it in braces, as {orders} or {orders.count}.
 */
function renameCubeInModel(text: string, rename: CubeRename): string {
  const cubes = parseDocument(text).get("cubes", true);
  const names = mapsIn(cubes).flatMap((cube) => namedInCube(cube, rename));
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

/** Throws unless the new name is free and nothing is drafted on the cube. */
async function mustBeFree(context: Context, model: readonly Located[], rename: CubeRename) {
  const { from, to } = rename;
  if (from === to) {
    throw new CommandError("invalid_input", `${from} already has that name.`);
  }
  const draftedName = await hasNamedDraft(context, "cube", to);
  if (model.some(({ cube }) => cube.name === to) || draftedName) {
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
  const rename: CubeRename = { from, to };
  await mustBeFree(context, model, rename);
  const [own, ...rest] = modelFiles(model, home.file, rename);
  if (own === undefined) {
    throw new CommandError("invalid_file", `No file holds the cube ${from}.`);
  }
  const renamed = cubesIn(home.file, own.text).find(({ cube }) => cube.name === to);
  if (renamed === undefined) {
    throw new CommandError("invalid_file", `${home.file} couldn't be rewritten with ${to}.`);
  }
  const members = allMembersOf(model, home.cube);
  const cubes = cubesExtended(model, home.cube) ?? [home.cube];
  const metrics = new Set(cubes.flatMap(({ measures = [] }) => measures.map(({ name }) => name)));
  const refs = cubeRefs({ cube: from, members: members ?? membersOf(home.cube) }, to);
  // A cube that extends one the model doesn't have may be named by members Dipper can't list. Any
  // name is found then, but text changes only for the cube's own.
  const anyRefs = members === undefined ? cubeRefs({ cube: from }, to) : refs;
  return {
    noun: "cube",
    was: from,
    name: to,
    title: home.cube.title ?? from,
    modelFiles: [own, ...rest],
    matches: (text) => textUses(text, anyRefs),
    view: { cube: from, to, rest: (text) => renameCubeInViewSql(text, rename) },
    check: runnableMemberOf(renamed.cube),
    swap: (text) => renameInText(text, refs),
    swapSql: (sql, sqlContext) => renameInSql(sql, anyRefs, sqlContext),
    metrics: [...metrics].map((metric) => [`${from}.${metric}`, `${to}.${metric}`]),
  };
}

export async function renameCube(context: Context, from: string, to: string): Promise<Renamed> {
  return applyRename(context, async () => planRename(context, from, to));
}
