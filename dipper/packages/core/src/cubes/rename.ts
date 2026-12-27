// Renaming a cube (concept/metrics.md#renaming-a-cube): its name changes in the model and
// everywhere the client repo names one of its members, Cube runs it under the new name first,
// every file changes in one commit as the person, and what Dipper keeps outside the repo follows.
import { isMap, isNode, isScalar, isSeq, parseDocument, visit, type YAMLMap } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { FACTS_KEY } from "../model/column-facts.ts";
import {
  allMembersOf,
  cubesByName,
  cubesIn,
  findCube,
  membersOf,
  readModel,
  runnableMemberOf,
  type Located,
} from "../model/model.ts";
import { cubeRefs, renameInSql, renameInText, textUses, type Refs } from "../model/refs.ts";
import { applyRename, type Renamed, type RenamePlan } from "../model-rename.ts";
import type { Rewritten } from "../model-uses.ts";
import { applySplices, swap, type Splice } from "../model/write.ts";
import { draftedOn, hasNamedDraft } from "../model/open-drafts.ts";

/** A cube's name before and after. */
interface CubeRename {
  readonly from: string;
  readonly to: string;
}

/** Where the cube's reviewed columns say one points at the renamed cube (model/column-facts.ts). */
function namedInFacts(cube: YAMLMap, { from, to }: CubeRename): Splice[] {
  const facts = cube.getIn(["meta", FACTS_KEY], true);
  return (isSeq(facts) ? facts.items : []).flatMap((fact) =>
    isMap(fact) ? swap(fact.getIn(["relates_to", "cube"], true), from, to) : [],
  );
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
    ...namedInFacts(cube, { from, to }),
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

/** The keys that hold words and names. SQL is left out: orders.count there is a table's column. */
const WORDS = new Set<unknown>(["description", "meta"]);

/**
 * The text with the new name wherever a description or a meta, such as a metric's `copy_of`, names
 * one of the cube's members in full.
 */
function renameInWords(text: string, refs: Refs): string {
  const splices: Splice[] = [];
  visit(parseDocument(text), {
    Pair: (_, { key, value }) => {
      if (!isScalar(key) || !WORDS.has(key.value) || !isNode(value) || !value.range) {
        return undefined;
      }
      const [start, end] = value.range;
      for (const { 0: found, index } of text.slice(start, end).matchAll(refs.dotted)) {
        splices.push({ at: start + index, drop: found.length, text: refs.put });
      }
      return visit.SKIP;
    },
  });
  return applySplices(text, splices);
}

/**
 * A model file with the cube renamed: its own name, the joins and `extends` that name it, every
 * SQL that names it in braces, as {orders} or {orders.count}, and the words that name a member.
 */
function renameCubeInModel(text: string, rename: CubeRename, refs: Refs): string {
  const cubes = parseDocument(text).get("cubes", true);
  const names = (isSeq(cubes) ? cubes.items : []).flatMap((cube) =>
    isMap(cube) ? namedInCube(cube, rename) : [],
  );
  const inSql = braced(text, new RegExp(String.raw`\{${rename.from}(?=[.}])`, "g"), rename.to);
  return renameInWords(applySplices(text, [...names, ...inSql]), refs);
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
function modelFiles(
  model: readonly Located[],
  home: string,
  rename: CubeRename,
  refs: Refs,
): Rewritten[] {
  const texts = new Map(model.map(({ file, text }) => [file, text]));
  return [...texts]
    .map(([file, before]) => ({ file, before, text: renameCubeInModel(before, rename, refs) }))
    .filter(({ file, before, text }) => file === home || text !== before)
    .toSorted((a, b) => Number(b.file === home) - Number(a.file === home));
}

async function planRename(context: Context, from: string, to: string): Promise<RenamePlan> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, from);
  const rename: CubeRename = { from, to };
  await mustBeFree(context, model, rename);
  const members = allMembersOf(cubesByName(model), home.cube);
  const refs = cubeRefs({ cube: from, members: members ?? membersOf(home.cube) }, to);
  const [own, ...rest] = modelFiles(model, home.file, rename, refs);
  if (own === undefined) {
    throw new CommandError("invalid_file", `No file holds the cube ${from}.`);
  }
  const renamed = cubesIn(home.file, own.text).find(({ cube }) => cube.name === to);
  if (renamed === undefined) {
    throw new CommandError("invalid_file", `${home.file} couldn't be rewritten with ${to}.`);
  }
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
    metrics: (home.cube.measures ?? []).map(({ name }) => [`${from}.${name}`, `${to}.${name}`]),
  };
}

export async function renameCube(context: Context, from: string, to: string): Promise<Renamed> {
  return applyRename(context, async () => planRename(context, from, to));
}
