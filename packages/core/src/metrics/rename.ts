// Renaming a metric, a segment, or a dimension (concept/metrics.md#renaming-one): its name changes
// in its cube and everywhere the client repo names it, Cube runs it under the new name first, and
// every file changes in one commit as the person.
import { isMap, isScalar, isSeq, type Scalar, type YAMLMap } from "yaml";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { CommandError } from "../errors.ts";
import {
  cubesIn,
  findCube,
  membersOf,
  readModel,
  runnableMemberOf,
  type Located,
  type ModelCube,
} from "../model/model.ts";
import {
  dottedMemberPattern,
  granularitiesOf,
  ownBracedPattern,
  ownCubeDotPattern,
  renameMemberInSql,
  renameMemberInText,
  textUsesMember,
  type MemberTarget,
} from "../model/refs.ts";
import { applyRename, type Renamed, type RenamePlan } from "../model/rename.ts";
import type { Rewritten } from "../model/uses.ts";
import {
  applySplices,
  cubeMap,
  memberNode,
  swap,
  unreadable,
  type MemberRef,
  type Splice,
} from "../model/write.ts";
import type { Named } from "./change.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "./stored.ts";

/** Which kind of member is renamed, and what its commands call it. */
export type Kind = Omit<Named, "short">;

const DRAFTS = {
  metric: METRIC_DRAFTS,
  segment: SEGMENT_DRAFTS,
  dimension: DIMENSION_DRAFTS,
} as const;

/** Every scalar a list or a single value holds, when it is the name. */
function named(node: unknown, name: string): Scalar[] {
  const items = isSeq(node) ? node.items : [node];
  return items.filter((item) => isScalar(item)).filter((item) => item.value === name);
}

/** Where the cube's access policy names the member among those a group sees or doesn't. */
function inPolicy(cube: YAMLMap, name: string): Scalar[] {
  const policy = cube.get("access_policy", true);
  const entries = isSeq(policy) ? policy.items : [];
  return entries.flatMap((entry) => {
    const level = isMap(entry) ? entry.get("member_level", true) : undefined;
    return isMap(level)
      ? [...named(level.get("includes", true), name), ...named(level.get("excludes", true), name)]
      : [];
  });
}

/** Where the cube's meta names the member as the date its metrics are counted by. */
function asDate(cube: YAMLMap, name: string): Scalar[] {
  const meta = cube.get("meta", true);
  return isMap(meta) ? named(meta.get("date", true), name) : [];
}

/** A splice for each match of the pattern from `from` up to `to` in the text. */
function matches(
  text: string,
  pattern: RegExp,
  [from, to]: readonly [number, number],
  put: string,
): Splice[] {
  return [...text.slice(from, to).matchAll(pattern)].map((match): Splice => ({
    at: from + match.index,
    drop: match[0].length,
    text: put,
  }));
}

/**
 * The home cube's file with the member renamed: its own name, the access policy's lists, the
 * cube's date, and the SQL of the cube's other members, which names it as {name}, {CUBE.name}, or
 * by its full name. Throws invalid_file where the cube or the member can't be found in the text.
 */
function renameMemberIn(
  text: string,
  ref: MemberRef,
  to: string,
  granularities?: readonly string[],
): string {
  const { cube, item } = memberNode(text, ref);
  const { place, name } = ref;
  const range = cubeMap(text, place.cube).item.range;
  if (!range) {
    throw unreadable("can't be placed in its text");
  }
  const within: readonly [number, number] = [range[0], range[1]];
  const dates = place.list === "dimensions" ? asDate(cube, name) : [];
  const target: MemberTarget = {
    cube: place.cube,
    member: name,
    ...(granularities === undefined ? {} : { granularities }),
  };
  return applySplices(text, [
    ...swap(item.get("name", true), name, to),
    ...[...inPolicy(cube, name), ...dates].flatMap((node) => swap(node, name, to)),
    ...matches(text, ownBracedPattern(name, "g"), within, `{${to}}`),
    ...matches(text, ownCubeDotPattern(name, "g"), within, `CUBE.${to}`),
    ...matches(text, dottedMemberPattern(target, "g"), [0, text.length], `${place.cube}.${to}`),
  ]);
}

/** The kind the cube's member of this name is, in the words its commands use. */
function nounOf(cube: ModelCube, short: string): Kind["noun"] | undefined {
  const lists = [
    ["metric", cube.measures],
    ["segment", cube.segments],
    ["dimension", cube.dimensions],
  ] as const;
  return lists.find(([, list]) => (list ?? []).some((member) => member.name === short))?.[0];
}

/** The member's title. Throws unless the cube has it as this kind, and the new name is free. */
function titleOf({ cube }: Located, { noun, list }: Kind, short: string, to: string): string {
  const full = `${cube.name}.${short}`;
  const member = (cube[list] ?? []).find((each) => each.name === short);
  if (member === undefined) {
    const other = nounOf(cube, short);
    throw other === undefined
      ? new CommandError("not_found", `There is no ${noun} ${full}.`)
      : new CommandError("conflict", `${full} isn't a ${noun}. Rename it with kind ${other}.`);
  }
  if (short === to) {
    throw new CommandError("invalid_input", `${full} already has that name.`);
  }
  if (membersOf(cube).some((each) => each.name === to)) {
    throw new CommandError(
      "conflict",
      `${cube.name} already has a metric, dimension, or segment named ${to}. Pick another name.`,
    );
  }
  return member.title ?? short;
}

/** Throws while the member has a draft, which is kept by its name. */
async function mustBeFree(context: Context, { noun }: Kind, full: string): Promise<void> {
  const drafts = (await DRAFTS[noun].store(context)?.list()) ?? [];
  if (drafts.some(({ name }) => name === full)) {
    throw new CommandError(
      "conflict",
      `${full} has a draft. Publish it or discard it with draft.discard first, since a draft is kept by the name.`,
    );
  }
}

/** A query of the member under its new name, for Cube to run. */
function checkOf({ cube }: Located, { list }: Kind, name: string): CubeQuery | undefined {
  if (list === "measures") {
    return { measures: [name], limit: 1 };
  }
  if (list === "dimensions") {
    return { dimensions: [name], limit: 1 };
  }
  const over = runnableMemberOf(cube);
  return over && { ...over, segments: [name] };
}

/** The model's other files that name the member, rewritten. */
function otherModelFiles(
  model: readonly Located[],
  home: string,
  target: MemberTarget,
  to: string,
): Rewritten[] {
  const word = dottedMemberPattern(target);
  const files = new Map(model.map(({ file, text }) => [file, text]));
  return [...files]
    .filter(([file, text]) => file !== home && word.test(text))
    .map(([file, before]) => ({ file, before, text: renameMemberInText(before, target, to) }));
}

async function planRename(
  context: Context,
  kind: Kind,
  from: string,
  to: string,
): Promise<RenamePlan> {
  const [cubeName = "", short = ""] = from.split(".");
  const model = await readModel(context.repoDir);
  const home = findCube(model, cubeName);
  const title = titleOf(home, kind, short, to);
  const extending = model.find(({ cube }) => cube.extends === cubeName);
  if (extending !== undefined) {
    throw new CommandError(
      "conflict",
      `The ${extending.cube.name} cube extends ${cubeName}, which Dipper doesn't follow, so ${from} is renamed in the client repo.`,
    );
  }
  await mustBeFree(context, kind, from);
  const after = `${cubeName}.${to}`;
  const member = (home.cube[kind.list] ?? []).find((each) => each.name === short);
  const target: MemberTarget = {
    cube: cubeName,
    member: short,
    granularities: granularitiesOf(member),
  };
  const text = renameMemberIn(
    home.text,
    { place: { cube: cubeName, list: kind.list }, name: short },
    to,
    target.granularities,
  );
  const [renamed] = cubesIn(home.file, text).filter(({ cube }) => cube.name === cubeName);
  if (renamed === undefined || !(renamed.cube[kind.list] ?? []).some(({ name }) => name === to)) {
    throw new CommandError("invalid_file", `${home.file} couldn't be rewritten with ${after}.`);
  }
  const otherModels = otherModelFiles(model, home.file, target, to);
  return {
    noun: kind.noun,
    was: from,
    name: after,
    title,
    modelFiles: [{ file: home.file, before: home.text, text }, ...otherModels],
    matches: (fileText) => textUsesMember(fileText, target),
    view: { cube: cubeName, member: short, to },
    check: checkOf(renamed, kind, after),
    swap: (value) => renameMemberInText(value, target, to),
    swapSql: (sql, sqlContext) => renameMemberInSql(sql, target, to, sqlContext),
    metrics: [[from, after]],
  };
}

export async function renameMember(
  context: Context,
  kind: Kind,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<Renamed> {
  return applyRename(context, async () => planRename(context, kind, from, to));
}
