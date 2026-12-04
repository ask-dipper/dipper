// A client repo's text with a cube under a new name (concept/metrics.md#renaming-a-cube). Each
// name is swapped in place, so every other character stays.
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import { membersOf, type ModelCube, type ModelMember } from "../model/model.ts";
import { renameCubeInText } from "../model/refs.ts";
import { applySplices, swap, type Splice } from "../model/write.ts";

/** A cube's name before and after, with the members that are named through it. */
export interface CubeRename {
  readonly from: string;
  readonly to: string;
  readonly cube: ModelCube;
  readonly members?: readonly ModelMember[];
}

/** A file outside the model with each of the cube's members under the cube's new name. */
export function renameCubeIn(text: string, { from, to, cube, members }: CubeRename): string {
  return renameCubeInText(text, { cube: from, members: members ?? membersOf(cube) }, to);
}

/** Where one cube of a model file names the cube: as itself, as what it extends, or in a join. */
function named(cube: YAMLMap, { from, to }: CubeRename): Splice[] {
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
export function renameCubeInModel(text: string, rename: CubeRename): string {
  const cubes = parseDocument(text).get("cubes", true);
  const names = (isSeq(cubes) ? cubes.items : []).flatMap((cube) =>
    isMap(cube) ? named(cube, rename) : [],
  );
  const inSql = braced(text, new RegExp(String.raw`\{${rename.from}(?=[.}])`, "g"), rename.to);
  return applySplices(text, [...names, ...inSql]);
}

/**
 * A view file's SQL with the cube renamed where it names one of the cube's members, as
 * {orders.count}. A bare {orders} stays: in a view that is a field of the view's own.
 */
export function renameCubeInViewSql(text: string, { from, to }: CubeRename): string {
  return applySplices(text, braced(text, new RegExp(String.raw`\{${from}(?=\.)`, "g"), to));
}
