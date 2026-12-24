// Who sees each member of a new cube (concept/metrics.md#adding-a-cube). The cube names its
// groups, and nobody else sees it. A group never sees here a column another cube on the same mart
// hides from it, so a second cube can't show what the first one's access policy keeps back.
import { CommandError } from "../errors.ts";
import type { ModelCube, PolicyEntry } from "../model/model.ts";
import { peersShow, type Peer } from "../model/visibility.ts";

/** A member of the new cube, with the columns of the cube it reads. */
export interface Readable {
  readonly name: string;
  /** The name people see, as the draft gives it. */
  readonly title: string;
  readonly what: "metric" | "dimension" | "segment";
  readonly columns: readonly string[];
  /** The groups the person narrowed it to, when they did. */
  readonly groups?: readonly string[] | undefined;
}

export interface Asked {
  readonly members: readonly Readable[];
  /** The cube's groups. */
  readonly groups: readonly string[];
  /** The cubes already on a mart the cube reads. */
  readonly others: readonly Peer[];
  /** The key's dimension, which every group needs and nobody queries. */
  readonly key: string;
}

export interface Access {
  readonly policy: PolicyEntry[];
  /** Each member's groups, by its name. */
  readonly visibleTo: ReadonlyMap<string, string[]>;
  readonly warnings: string[];
}

/** Throws when another cube's policy is one Dipper can't reason about. */
function mustBeReadable(others: readonly ModelCube[]): void {
  const odd = others.find(
    (cube) =>
      cube.extends !== undefined ||
      (cube.access_policy ?? []).some((entry) => entry.group === undefined),
  );
  if (odd !== undefined) {
    throw new CommandError(
      "invalid_file",
      `The ${odd.name} cube reads the same mart, and it extends another cube or has an access policy line with no group, so Dipper can't tell who may see the mart's columns. Change that cube with cube.edit first, so it extends nothing and each line names a group.`,
    );
  }
}

const list = (names: readonly string[]): string => names.join(", ");
const them = (names: readonly string[]): string => (names.length === 1 ? "it" : "them");

/** The member's groups. Throws when it is narrowed to a group that may not see it. */
function groupsOf(member: Readable, { groups, others }: Asked): string[] {
  const may = (group: string): boolean =>
    member.columns.every((column) => peersShow(others, group, column));
  const asked = member.groups ?? groups;
  const outside = asked.filter((group) => !groups.includes(group));
  if (outside.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${member.name} is narrowed to ${list(outside)}, which the cube isn't for. A ${member.what}'s groups are among the cube's: ${list(groups)}.`,
    );
  }
  const allowed = asked.filter(may);
  const blocked = asked.filter((group) => !allowed.includes(group));
  if (blocked.length > 0 && (member.groups !== undefined || allowed.length === 0)) {
    throw new CommandError(
      "forbidden",
      `${list(blocked)} can't see ${member.name}: another cube on the mart hides ${list(member.columns)} from ${them(blocked)}.`,
    );
  }
  return allowed;
}

/** The new cube's access policy, and who sees each member. Throws when it can't be as asked. */
export function accessOf(asked: Asked): Access {
  mustBeReadable(asked.others.map(({ cube }) => cube));
  const { members, groups, key } = asked;
  const visibleTo = new Map(members.map((member) => [member.name, groupsOf(member, asked)]));
  const warnings = members.flatMap((member) => {
    const hidden = groups.filter((group) => !(visibleTo.get(member.name) ?? []).includes(group));
    return member.groups === undefined && hidden.length > 0
      ? [
          `${member.name} is hidden from ${list(hidden)}, since another cube on the mart hides ${list(member.columns)} from ${them(hidden)}.`,
        ]
      : [];
  });
  const policy = groups.map((group) => {
    const seen = members
      .filter((member) => (visibleTo.get(member.name) ?? []).includes(group))
      .map((member) => member.name);
    const includes = seen.length === members.length ? ("*" as const) : [...new Set([key, ...seen])];
    return { group, member_level: { includes } };
  });
  return { policy, visibleTo, warnings };
}
