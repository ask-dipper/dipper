// Renaming a metric, a segment, or a dimension (concept/metrics.md#renaming-one): its name changes
// in its cube and everywhere the client repo names it, Cube runs it under the new name first, and
// every file changes in one commit as the person.
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { CUBE_YAML_DRAFTS } from "../cubes/stored.ts";
import { CommandError } from "../errors.ts";
import type { Named } from "./change.ts";
import type { DraftFile } from "../model/cube-draft.ts";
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
  renameMemberInSql,
  textUsesMember,
  type MemberTarget,
} from "../model/refs.ts";
import { applyRename, type Renamed, type RenamePlan } from "./rename-plan.ts";
import { renameIn, renameMemberIn } from "./rename-text.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "./stored.ts";
import { filesNaming } from "./uses.ts";
import { renameViewSources } from "./view-rename.ts";

/** Which kind of member is renamed, and what its commands call it. */
export type Kind = Omit<Named, "short">;

const DRAFTS = {
  metric: METRIC_DRAFTS,
  segment: SEGMENT_DRAFTS,
  dimension: DIMENSION_DRAFTS,
} as const;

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

/** Throws while the member or its cube's YAML has a draft, which is kept by its name. */
async function mustBeFree(context: Context, { noun }: Kind, full: string): Promise<void> {
  const cubeName = full.split(".", 1)[0] ?? "";
  const [drafts, yamlDrafts] = await Promise.all([
    DRAFTS[noun].store(context)?.list(),
    CUBE_YAML_DRAFTS.store(context)?.list(),
  ]);
  if ((drafts ?? []).some(({ name }) => name === full)) {
    throw new CommandError(
      "conflict",
      `${full} has a draft. Publish it or discard it with draft.discard first, since a draft is kept by the name.`,
    );
  }
  if ((yamlDrafts ?? []).some(({ name }) => name === cubeName)) {
    throw new CommandError(
      "conflict",
      `${cubeName} has a cube YAML draft. Publish it or discard it with draft.discard first.`,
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

/** The model's other files that name the member, each once. */
function otherModelFiles(model: readonly Located[], home: string, word: RegExp): DraftFile[] {
  const files = new Map(model.map(({ file, text }) => [file, text]));
  return [...files]
    .filter(([file, text]) => file !== home && word.test(text))
    .map(([file, text]) => ({ file, text }));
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
  const others = [
    ...otherModelFiles(model, home.file, dottedMemberPattern(target)),
    ...(await filesNaming(context.repoDir, (fileText) => textUsesMember(fileText, target))),
  ].map((each) => ({
    file: each.file,
    before: each.text,
    text: renameIn(each.text, target, to),
  }));
  const views = await renameViewSources(context.repoDir, { cube: cubeName, member: short, to });
  return {
    noun: kind.noun,
    was: from,
    name: after,
    title,
    files: [{ file: home.file, before: home.text, text }, ...views, ...others],
    check: checkOf(renamed, kind, after),
    swap: (value) => renameIn(value, target, to),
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
