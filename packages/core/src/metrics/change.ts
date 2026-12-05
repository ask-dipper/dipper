// Changing or removing a metric, a segment, or a dimension (concept/metrics.md#changing-or-removing-one):
// one Dipper added or one a person wrote in the model. One in use can change, once whoever
// changes it has been told what uses it, and can't be removed, which would break what does.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { membersOf, type Located, type ModelCube, type ModelMember } from "../model/model.ts";
import type { MemberList } from "../model/write.ts";
import { usesOf } from "../model/uses.ts";

const Made = Type.Object({ made_in_dipper: Type.Literal(true) });
const Dated = Type.Object({ date: Type.String() });

/** Whether the member carries the mark of one added from Dipper, or is a dimension of a cube that does. */
export function madeInDipper(cube: ModelCube, list: MemberList, member: ModelMember): boolean {
  return Value.Check(Made, member.meta) || (list === "dimensions" && Value.Check(Made, cube.meta));
}

/** Whether the dimension is the date the cube's metrics are counted by. */
const isDateOf = (cube: ModelCube, member: ModelMember): boolean =>
  Value.Check(Dated, cube.meta) && cube.meta.date === member.name;

/** Throws when the dimension is the cube's key, which Dipper counts only when a cube is added. */
function mustBeFree(cube: ModelCube, member: ModelMember): void {
  if (member.primary_key === true) {
    throw new CommandError(
      "conflict",
      `${cube.name}.${member.name} is the cube's key, so it is changed in the client repo.`,
    );
  }
}

/** A member of a cube by its short name, and which of the cube's lists it is in. */
export interface Named {
  readonly noun: "metric" | "segment" | "dimension";
  readonly list: MemberList;
  /** Its name in its cube, such as big_orders. */
  readonly short: string;
}

/** A member the model already has, with everything that uses it, in words a person can act on. */
export interface Existing {
  readonly member: ModelMember;
  readonly uses: string[];
  /** True for the dimension the cube's metrics are counted by, which stays a time and stays. */
  readonly date: boolean;
}

/**
 * The cube's member a draft by this name would change, or undefined when the cube has nothing by
 * the name. Throws conflict when the name is something the draft may not change: another kind of
 * member, or a dimension its cube can't do without.
 */
export async function changeable(
  context: Context,
  model: readonly Located[],
  { cube }: Located,
  { noun, list, short }: Named,
): Promise<Existing | undefined> {
  if (!membersOf(cube).some((member) => member.name === short)) {
    return undefined;
  }
  const full = `${cube.name}.${short}`;
  const own = (cube[list] ?? []).find((member) => member.name === short);
  if (own === undefined) {
    throw new CommandError(
      "conflict",
      `${cube.name} already has a metric, dimension, or segment named ${short}, and it isn't a ${noun}. Pick another name.`,
    );
  }
  if (list === "dimensions") {
    mustBeFree(cube, own);
  }
  return {
    member: own,
    uses: await usesOf(context, model, full),
    date: list === "dimensions" && isDateOf(cube, own),
  };
}

/**
 * The cube's member to remove, or undefined when the cube has nothing by the name. Throws
 * conflict as changeable does, and when anything uses the member.
 */
export async function removable(
  context: Context,
  model: readonly Located[],
  home: Located,
  named: Named,
): Promise<ModelMember | undefined> {
  const existing = await changeable(context, model, home, named);
  if (existing?.date === true) {
    throw new CommandError(
      "conflict",
      `${home.cube.name}.${named.short} is the date the cube's metrics are counted by, so it can't be removed. Change the cube's date with cube.change first.`,
    );
  }
  if (existing !== undefined && existing.uses.length > 0) {
    throw new CommandError(
      "conflict",
      `${home.cube.name}.${named.short} is used by ${existing.uses.join(", ")}. A ${named.noun} can be removed only while nothing uses it, so nothing that reads it breaks. Take it out of those first.`,
    );
  }
  return existing?.member;
}

/** What a draft says when it would change a member something uses. */
export function usesNote(name: string, uses: readonly string[]): string[] {
  return uses.length === 0
    ? []
    : [
        `${name} is used by ${uses.join(", ")}. Publishing changes what ${uses.length === 1 ? "it shows" : "each of them shows"}, so check with whoever relies on ${uses.length === 1 ? "it" : "them"} first.`,
      ];
}
