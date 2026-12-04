// Changing who sees a whole cube (concept/metrics.md#changing-who-sees-a-cube): the groups its
// access policy names. A group that stays keeps what it sees, a group that goes loses the cube,
// and a new group sees what every group sees now, less any column another cube on the mart hides
// from it. Nothing is written here.
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { editPolicy, printPolicy } from "../metrics/member-edit.ts";
import {
  findCube,
  membersOf,
  readModel,
  type Located,
  type ModelCube,
  type ModelMember,
  type PolicyEntry,
} from "../model/model.ts";
import { usesOfCube } from "../metrics/uses.ts";
import { peersShow, type Peer } from "../metrics/visibility.ts";
import { EVERYONE, sees } from "../model/policy.ts";
import type { AudienceDraft } from "./audience-draft.ts";
import { checkOf } from "./change.ts";
import { peersOf, readingOf } from "./reads.ts";

/** One of the cube's members, with the groups that see it now and once published. */
interface Seen {
  readonly name: string;
  readonly title: string;
  readonly before: string[];
  readonly after: string[];
}

/** The change worked out and not yet made. */
export interface AudiencePlan {
  readonly name: string;
  readonly file: string;
  /** The file's text once changed. */
  readonly text: string;
  /** The access policy as the file will hold it, in YAML. */
  readonly policy: string;
  readonly groups: string[];
  /** The groups that see nothing of the cube now and will see some of it. */
  readonly gains: string[];
  /** The groups that see some of the cube now and will see nothing of it. */
  readonly loses: string[];
  readonly members: Seen[];
  readonly warnings: string[];
  readonly uses: string[];
  /** A query that makes Cube compile and run the cube, when it has a metric. */
  readonly check: CubeQuery | undefined;
}

const AND = new Intl.ListFormat("en", { type: "conjunction" });
const OR = new Intl.ListFormat("en", { type: "disjunction" });

/** Names in a row, such as "a, b, and c", or with "or" before the last. */
const and = (names: readonly string[], last: "and" | "or" = "and"): string =>
  (last === "and" ? AND : OR).format(names);

/** The groups the cube's policy names. Every person, where it has none. */
function groupsNow(cube: ModelCube): string[] {
  const policy = cube.access_policy;
  if (cube.extends !== undefined || policy?.some((entry) => entry.group === undefined) === true) {
    throw new CommandError(
      "invalid_file",
      `The ${cube.name} cube extends another cube or has an access policy line with no group, so Dipper can't tell who sees it now. Change who sees it in the client repo.`,
    );
  }
  return policy === undefined ? [EVERYONE] : policy.flatMap(({ group }) => group ?? []);
}

/** The groups asked for, once each. Throws when they change nothing or can't be as asked. */
async function asked(context: Context, draft: AudienceDraft, now: string[]): Promise<string[]> {
  const groups = [...new Set(draft.groups)];
  const every = listGroups(await readAccessFile(context.repoDir));
  const unknown = groups.filter((group) => !every.includes(group));
  if (unknown.length > 0) {
    throw new CommandError("invalid_input", `access.yaml has no group ${unknown.join(", ")}.`);
  }
  const added = groups.filter((group) => !now.includes(group));
  if (added.length === 0 && groups.length === now.length) {
    throw new CommandError(
      "invalid_input",
      `${draft.cube} is already for ${and(now)}, so there is nothing to change.`,
    );
  }
  const covered = added.filter((group) => group !== EVERYONE);
  if (groups.includes(EVERYONE) && covered.length > 0) {
    throw new CommandError(
      "invalid_input",
      `everyone holds every person, so ${and(covered)} ${covered.length === 1 ? "sees" : "see"} ${draft.cube} through it already. Name everyone without ${and(covered, "or")}, or leave everyone out to show the cube to fewer people.`,
    );
  }
  return groups;
}

/** The words a member's SQL and filters hold, which name the columns it reads. */
const wordsIn = ({ sql = "", filters = [] }: ModelMember): string[] =>
  [sql, ...filters.map((filter) => filter.sql)]
    .join(" ")
    .split(/[^A-Za-z0-9_]+/)
    .filter((word) => word !== "" && word !== "CUBE");

/** Why a new group doesn't see a member, in words. */
interface Kept {
  readonly member: string;
  readonly why: string;
}

/** What a new group sees: the policy line for it, and each member kept from it, with why. */
interface Shown {
  readonly entry: PolicyEntry;
  readonly kept: Kept[];
}

/**
 * The policy line that shows a new group what every group sees now, less what reads a column
 * another cube on the mart hides from it. Throws when that leaves it nothing.
 */
function shownTo(group: string, cube: ModelCube, others: readonly Peer[]): Shown {
  const now = groupsNow(cube);
  const kept = membersOf(cube).flatMap((member): Kept[] => {
    if (!now.every((each) => sees(cube, each, member.name))) {
      return [
        {
          member: member.name,
          why: `since not every group that sees the cube now sees it. Draft it with ${group} among its groups to show it.`,
        },
      ];
    }
    const hides = others.flatMap((other) =>
      wordsIn(member)
        .filter((column) => !peersShow([other], group, column))
        .map((column) => `the ${other.cube.name} cube hides ${column} from it.`),
    );
    return hides.slice(0, 1).map((why) => ({ member: member.name, why: `since ${why}` }));
  });
  if (kept.length === membersOf(cube).length) {
    throw new CommandError(
      "forbidden",
      `${group} could see nothing of ${cube.name}: ${kept.map(({ member, why }) => `${member} stays hidden, ${why}`).join(" ")}`,
    );
  }
  const excludes = kept.map(({ member }) => member);
  return {
    entry: {
      group,
      member_level: { includes: "*", ...(excludes.length === 0 ? {} : { excludes }) },
    },
    kept,
  };
}

/** What a draft says of the groups that gain the cube, which each see nothing of it now. */
function gainNotes(cube: ModelCube, shown: readonly Shown[]): string[] {
  const total = membersOf(cube).length;
  return shown.map(({ entry, kept }) => {
    const group = entry.group ?? "";
    const hidden = kept.map(
      ({ member, why }) => ` ${cube.name}.${member} stays hidden from ${group}, ${why}`,
    );
    return `Publishing shows ${cube.title ?? cube.name} to ${group}: ${String(total - kept.length)} of its ${String(total)} metrics and dimensions.${hidden.join("")}`;
  });
}

interface Moved {
  readonly cube: ModelCube;
  readonly groups: readonly string[];
  readonly members: readonly Seen[];
  readonly loses: readonly string[];
  readonly uses: readonly string[];
}

/** What a draft says of the people who lose the cube, or part of it. */
function lossNotes({ cube, groups, members, loses, uses }: Moved): string[] {
  const used =
    uses.length === 0
      ? ""
      : ` It is used by ${and(uses)}, which ${uses.length === 1 ? "shows" : "show"} them nothing from it after.`;
  const whole = loses.includes(EVERYONE)
    ? [`Publishing hides ${cube.name} from everyone who isn't in ${and(groups, "or")}.${used}`]
    : loses.length > 0
      ? [
          `Publishing hides ${cube.name} from people who see it only through ${and(loses, "or")}.${used}`,
        ]
      : [];
  const part = groups.flatMap((group) => {
    const lost = members
      .filter(({ before, after }) => before.includes(group) && !after.includes(group))
      .map(({ name }) => name);
    return lost.length === 0
      ? []
      : [`${group} stops seeing ${and(lost)}, which it saw through a group that goes.`];
  });
  return [...whole, ...part];
}

/** The cube's policy lines for the groups that stay, as written. */
const staying = (cube: ModelCube, groups: readonly string[]): PolicyEntry[] =>
  (cube.access_policy ?? []).filter(({ group }) => group !== undefined && groups.includes(group));

/** Each member with who sees it in each cube, among the groups either names. */
function seenIn(before: ModelCube, after: ModelCube, groups: readonly string[]): Seen[] {
  return membersOf(before).map((member) => ({
    name: `${before.name}.${member.name}`,
    title: member.title ?? member.name,
    before: groups.filter((group) => sees(before, group, member.name)),
    after: groups.filter((group) => sees(after, group, member.name)),
  }));
}

/** The cubes that read a mart this one reads. None for a cube with SQL of its own. */
function othersOn(model: readonly Located[], cube: ModelCube): Peer[] {
  const reading = readingOf(cube);
  return reading === undefined ? [] : peersOf(model, reading);
}

/** The change that shows the cube to the groups asked for. Throws when it can't be as asked. */
export async function planAudience(context: Context, draft: AudienceDraft): Promise<AudiencePlan> {
  const model = await readModel(context.repoDir);
  const { cube, file, text } = findCube(model, draft.cube);
  const now = groupsNow(cube);
  const groups = await asked(context, draft, now);
  const others = othersOn(model, cube);
  const shown = groups
    .filter((group) => !now.includes(group))
    .map((group) => shownTo(group, cube, others));
  const policy = [...staying(cube, groups), ...shown.map(({ entry }) => entry)];
  const members = seenIn(cube, { ...cube, access_policy: policy }, [
    ...new Set([...now, ...groups]),
  ]);
  const sawSome = (group: string, when: "before" | "after"): boolean =>
    members.some((member) => member[when].includes(group));
  const loses = now.filter((group) => sawSome(group, "before") && !sawSome(group, "after"));
  const gains = groups.filter((group) => !sawSome(group, "before") && sawSome(group, "after"));
  const gained = shown.filter(({ entry }) => gains.includes(entry.group ?? ""));
  const uses = loses.length === 0 ? [] : await usesOfCube(context, model, cube.name);
  return {
    name: cube.name,
    file,
    text: editPolicy(text, cube.name, policy),
    policy: printPolicy(policy),
    groups,
    gains,
    loses,
    members,
    warnings: [...gainNotes(cube, gained), ...lossNotes({ cube, groups, members, loses, uses })],
    uses,
    check: checkOf(cube, undefined),
  };
}
