// Places a drafted member in an existing cube, including its access policy. The caller prepares
// the member and resolves what it reads before planning the YAML edit.
import { CommandError } from "../errors.ts";
import { editMember } from "./member-edit.ts";
import { cubesIn, findCube, type Located, type ModelCube, type PolicyEntry } from "./model.ts";
import { sees } from "./policy.ts";
import { keptAudience, policyFor, visibleTo, withoutMember, type Asked } from "./visibility.ts";
import { addMember, type Measure, type MemberList, type MemberRef } from "./write.ts";

/** Refuses any group the person named that access.yaml does not have. */
export function mustKnowGroups(
  everyGroup: readonly string[],
  narrowed: readonly string[] | undefined,
): void {
  const unknown = (narrowed ?? []).filter((group) => !everyGroup.includes(group));
  if (unknown.length > 0) {
    throw new CommandError("invalid_input", `access.yaml has no group ${unknown.join(", ")}.`);
  }
}

interface Placing extends Omit<Asked, "home"> {
  readonly home: Located;
  readonly target: { readonly list: MemberList; readonly short: string };
  readonly member: Measure;
  readonly changes: boolean;
}

export interface PlannedMember {
  /** The cube file's text once changed. */
  readonly text: string;
  /** The groups that can see the member. */
  readonly visibleTo: string[];
  /** Whether it shows a member the model has to a group that doesn't see it now. */
  readonly widens: boolean;
}

/** The new cube YAML and the groups that can see the member it adds or changes. */
export function planMember({
  home,
  target: { list, short },
  member,
  changes,
  ...audience
}: Placing): PlannedMember {
  // The old definition must not decide who can read the new definition's sources.
  const before = changes ? withoutMember(home.cube, list, short) : home.cube;
  const asked = { ...audience, home: before };
  const groups = changes ? keptAudience(home.cube, short, asked) : visibleTo(asked);
  const ref = { place: { cube: home.cube.name, list }, name: short };
  const policy = policyFor(before, short, groups);
  const text = changes
    ? editMember(home.text, ref, member, rewritten(home, before, policy))
    : addMember(home.text, ref.place, member, policy);
  mustHold(home.file, text, ref);
  const widens = changes && groups.some((group) => !sees(home.cube, group, short));
  return { text, visibleTo: groups, widens };
}

/** The policy to write on an edit, unless the original cube's policy already says the same. */
function rewritten(
  home: Located,
  before: ModelCube,
  policy: readonly PolicyEntry[] | undefined,
): readonly PolicyEntry[] | undefined {
  const next = policy ?? before.access_policy;
  return JSON.stringify(next) === JSON.stringify(home.cube.access_policy) ? undefined : next;
}

/** Reads the edited file back to verify it still defines the member in the right cube and list. */
function mustHold(file: string, text: string, { place, name }: MemberRef): void {
  const { cube } = findCube(cubesIn(file, text), place.cube);
  if (!(cube[place.list] ?? []).some((member) => member.name === name)) {
    throw new CommandError("invalid_file", `Dipper couldn't add ${name} to ${file}.`);
  }
}
