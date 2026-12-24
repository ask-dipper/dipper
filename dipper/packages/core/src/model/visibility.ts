// Which groups see a new metric (concept/metrics.md#adding-a-metric): only those that already see
// everything it is built from, so a metric can't show a group data its cube's access policy hides.
import { CommandError } from "../errors.ts";
import { recordedFacts, sameColumn, unreviewed, type ReadFacts } from "./column-facts.ts";
import { membersOf, sqlOf, type Located, type ModelCube, type PolicyEntry } from "./model.ts";
import { EVERYONE, isPersonal, sees } from "./policy.ts";
import { warehouseMarts } from "./warehouse.ts";

/** What a new metric is built from. */
interface Sources {
  /** Columns of its own cube. */
  readonly columns: readonly string[];
  /** Members by full name, such as orders.count. */
  readonly members: readonly string[];
}

/** The cube's members whose SQL names the column. */
export function readersOf(cube: ModelCube, column: string): string[] {
  // SQL names match in any case, and a member may write its cube as {CUBE} or by name.
  const word = new RegExp(String.raw`(?<![\w.])${column}(?!\w)|\{\w+\}\.${column}(?!\w)`, "i");
  return membersOf(cube)
    .filter((member) => sqlOf(member).some((sql) => word.test(sql)))
    .map((member) => member.name);
}

/**
 * Whether a group may read one of the cube's columns: when no member reads the column, which
 * leaves it to the cube's policy, or when the group sees a member that does.
 */
function seesColumn(cube: ModelCube, group: string, column: string): boolean {
  const readers = readersOf(cube, column);
  return readers.length === 0 || readers.some((name) => sees(cube, group, name));
}

/**
 * Another cube that reads some of the same mart columns as one being changed, with the name it reads
 * each of that cube's columns by: undefined where it doesn't read the column.
 */
export interface Peer {
  readonly cube: ModelCube;
  readonly nameOf: (column: string) => string | undefined;
  /**
   * Set when only a table named in SQL written by hand links the two, so the names may not mean
   * the same column. It can mark one personal, and says nothing of which groups see it.
   */
  readonly flagsOnly?: boolean;
}

/** Whether every peer lets the group read the column, where it reads it. */
export const peersShow = (peers: readonly Peer[], group: string, column: string): boolean =>
  peers.every(({ cube, nameOf, flagsOnly }) => {
    const name = nameOf(column);
    return flagsOnly === true || name === undefined || seesColumn(cube, group, name);
  });

/** Whether the cube's own review of its columns marks this one as personal data. */
function markedIn(cube: ModelCube, column: string): boolean {
  const [own] = warehouseMarts(cube);
  return [...recordedFacts(cube), ...(own?.columns ?? [])].some(
    ({ name, pii }) => pii === true && sameColumn(name, column),
  );
}

/** The peers whose own review or definition marks the column as personal data, by name. */
export const peersMarking = (peers: readonly Peer[], column: string): string[] =>
  peers.flatMap(({ cube, nameOf }) => {
    const name = nameOf(column);
    return name !== undefined && markedIn(cube, name) ? [cube.name] : [];
  });

/** Whether a peer flags the column as personal data, where it reads it. */
export const peersFlag = (peers: readonly Peer[], column: string): boolean =>
  peers.some(({ cube, nameOf }) => {
    const name = nameOf(column);
    return name !== undefined && (markedIn(cube, name) || personalIn(cube, [name]).length > 0);
  });

/** The columns among these that a member of the cube flagged as personal data reads. */
export function personalIn(cube: ModelCube, columns: readonly string[]): string[] {
  const flagged = new Set(
    membersOf(cube)
      .filter((member) => isPersonal(member.meta))
      .map((member) => member.name),
  );
  return columns.filter((column) => readersOf(cube, column).some((name) => flagged.has(name)));
}

function customerDetails(names: readonly string[]): CommandError {
  return new CommandError(
    "forbidden",
    `${names.join(", ")} holds customer details (pii: true), which Dipper metrics and segments can't read. Use a hashed key or a count instead.`,
  );
}

/**
 * Throws when a column holds customer details, which Dipper metrics and segments may not read, or
 * when nobody has said whether it does.
 */
function refusePersonal({ home, sources, peers = [], facts }: Asked): void {
  const { columns } = sources;
  const here = new Set(personalIn(home, columns));
  const personal = columns.filter(
    (column) =>
      here.has(column) ||
      facts?.personal.has(column.toLowerCase()) === true ||
      peersFlag(peers, column),
  );
  if (personal.length > 0) {
    throw customerDetails(personal);
  }
  if (facts !== undefined && facts.unreviewed.length > 0 && home.extends === undefined) {
    throw unreviewed(home.name, facts.unreviewed);
  }
}

/** Refuses a member that reads a cube with `extends`, whose columns and policy are elsewhere. */
export const extendsAnother = (cube: string, noun: "metric" | "dimension"): CommandError =>
  new CommandError(
    "invalid_file",
    `The ${cube} cube extends another cube, so Dipper can't tell who sees what it reads. Add the ${noun} with cube.edit, which changes the file itself.`,
  );

/**
 * Throws when a member a metric names holds customer details, or when a cube it reads takes
 * its members and policy from another cube with `extends`, which Dipper doesn't follow.
 */
function refuseUnread(
  home: ModelCube,
  members: readonly string[],
  cubes: ReadonlyMap<string, ModelCube>,
  flags: boolean,
): void {
  const named = members.map((member) => {
    const [cubeName = "", name = ""] = member.split(".");
    return { member, name, cube: cubes.get(cubeName) };
  });
  const inherited = [home, ...named.flatMap(({ cube }) => (cube === undefined ? [] : [cube]))].find(
    (cube) => cube.extends !== undefined,
  );
  if (inherited !== undefined) {
    throw extendsAnother(inherited.name, "metric");
  }
  const personal = named
    .filter(({ cube, name }) =>
      membersOf(cube ?? home).some((m) => m.name === name && isPersonal(m.meta)),
    )
    .map(({ member }) => member);
  // A dimension that reads one is flagged in its turn, so masking still holds.
  if (personal.length > 0 && !flags) {
    throw customerDetails(personal);
  }
}

/** Throws when a policy names something other than groups, which Dipper can't reason about. */
function groupsIn(cube: ModelCube): string[] | undefined {
  const policy = cube.access_policy;
  if (policy === undefined) {
    return undefined;
  }
  return policy.map((entry) => {
    if (entry.group === undefined) {
      throw new CommandError(
        "invalid_file",
        `The ${cube.name} cube's access policy has a line with no group, so Dipper can't tell who would see a new metric. Add the metric with cube.edit, which changes the file itself.`,
      );
    }
    return entry.group;
  });
}

export interface Asked {
  readonly home: ModelCube;
  readonly model: readonly Located[];
  readonly sources: Sources;
  /** Every group in access.yaml, for a cube with no policy. */
  readonly everyGroup: readonly string[];
  /** The groups the person narrowed it to, when they did. */
  readonly narrowed?: readonly string[] | undefined;
  /** A peer cube's restricted columns keep their audience in this cube. */
  readonly peers?: readonly Peer[];
  /** What is known of the columns it reads. Left out for a dimension, whose planner checks them. */
  readonly facts?: ReadFacts;
  /** A dimension can be flagged as personal data by its planner. */
  readonly dimension?: true;
}

/**
 * The groups that will see the metric: those the cube's policy names, or every group when it has
 * none, that see everything the metric is built from, narrowed to the groups the person asked
 * for. `everyone` alone when everyone will. Throws when no group can see it all, or when the
 * person asked for a group that can't.
 */
export function visibleTo(asked: Asked): string[] {
  const { narrowed } = asked;
  const what = asked.dimension === undefined ? "metric" : "dimension";
  const able = ableGroups(asked);
  if (able.length === 0) {
    throw new CommandError(
      "forbidden",
      `No group can see everything this ${what} is built from, so nobody could query it.`,
    );
  }
  const wider = (narrowed ?? []).filter(
    (group) => !able.includes(group) && !able.includes(EVERYONE),
  );
  if (wider.length > 0) {
    throw new CommandError(
      "forbidden",
      `${wider.join(", ")} can't see everything this ${what} is built from, so the ${what} can't be shown to ${wider.length === 1 ? "it" : "them"}. The groups that can: ${able.join(", ")}.`,
    );
  }
  if (narrowed !== undefined && !narrowed.includes(EVERYONE)) {
    return [...new Set(narrowed)];
  }
  return able.includes(EVERYONE) ? [EVERYONE] : able;
}

/**
 * The groups that see a member once it is changed, when the draft names none: those that see it
 * now and can see what it is now built from. So a change never shows a member to a group that
 * didn't see it, unless the person says so.
 */
export function keptAudience(cube: ModelCube, name: string, asked: Asked): string[] {
  const able = visibleTo(asked);
  if (asked.narrowed !== undefined) {
    return able;
  }
  const now = (groupsIn(cube) ?? asked.everyGroup).filter((group) => sees(cube, group, name));
  if (now.includes(EVERYONE)) {
    return able;
  }
  const kept = able.includes(EVERYONE) ? now : now.filter((group) => able.includes(group));
  if (kept.length === 0) {
    throw new CommandError(
      "forbidden",
      `No group that sees ${name} now can see everything it would be built from. Name the groups to show it to.`,
    );
  }
  return [...new Set(kept)];
}

/** The cube's groups that see everything the member is built from. */
function ableGroups(asked: Asked): string[] {
  const { home, model, sources, everyGroup, peers = [], dimension } = asked;
  if (dimension !== true) {
    refusePersonal(asked);
  }
  const cubes = new Map(model.map(({ cube }) => [cube.name, cube]));
  refuseUnread(home, sources.members, cubes, dimension !== undefined);
  const canSee = (group: string): boolean =>
    sources.columns.every(
      (column) => seesColumn(home, group, column) && peersShow(peers, group, column),
    ) &&
    sources.members.every((member) => {
      const [cubeName = "", name = ""] = member.split(".");
      const cube = cubes.get(cubeName);
      return cube !== undefined && sees(cube, group, name);
    });
  return [...new Set(groupsIn(home) ?? everyGroup)].filter(canSee);
}

/**
 * The cube's access policy once it shows the new metric to these groups alone, or undefined when
 * the policy as written already does.
 */
export function policyFor(
  cube: ModelCube,
  name: string,
  groups: readonly string[],
): PolicyEntry[] | undefined {
  const policy = cube.access_policy;
  const everyone = groups.includes(EVERYONE);
  if (policy === undefined) {
    return everyone
      ? undefined
      : [
          { group: EVERYONE, member_level: { includes: "*", excludes: [name] } },
          ...groups.map((group) => ({ group, member_level: { includes: "*" as const } })),
        ];
  }
  // When everyone sees it, no entry needs to leave it out.
  const changed = policy.map((entry) =>
    everyone || (entry.group !== undefined && groups.includes(entry.group))
      ? including(entry, name)
      : excluding(entry, name),
  );
  const added = groups
    .filter((group) => !policy.some((entry) => entry.group === group))
    .map((group) => ({ group, member_level: { includes: [name] } }));
  const next = [...changed, ...added];
  return JSON.stringify(next) === JSON.stringify(policy) ? undefined : next;
}

/** The entry, naming the metric where it lists the members its group sees. */
function including(entry: PolicyEntry, name: string): PolicyEntry {
  const includes = entry.member_level?.includes;
  return Array.isArray(includes)
    ? { ...entry, member_level: { ...entry.member_level, includes: [...includes, name] } }
    : entry;
}

/** The entry, leaving the metric out where its group would see every member. */
function excluding(entry: PolicyEntry, name: string): PolicyEntry {
  const { includes = "*", excludes = [] } = entry.member_level ?? {};
  return includes === "*"
    ? { ...entry, member_level: { includes, excludes: [...excludes, name] } }
    : entry;
}

/**
 * The cube as it would be without one of its members: the member gone from its list, and its
 * name gone from the access policy, with an entry that listed nothing else gone too. What a
 * change to the member, or its removal, starts from.
 */
export function withoutMember(
  cube: ModelCube,
  list: "measures" | "segments" | "dimensions",
  name: string,
): ModelCube {
  const policy = cube.access_policy
    ?.map((entry) => {
      const level = entry.member_level;
      if (level === undefined) {
        return entry;
      }
      const includes = Array.isArray(level.includes)
        ? level.includes.filter((each) => each !== name)
        : level.includes;
      const excludes = level.excludes?.filter((each) => each !== name);
      return {
        ...entry,
        member_level: {
          ...(includes === undefined ? {} : { includes }),
          ...(excludes === undefined || excludes.length === 0 ? {} : { excludes }),
        },
      };
    })
    .filter(({ member_level: level }, index) => {
      // An entry Dipper added for this member alone listed nothing else.
      const before = cube.access_policy?.[index]?.member_level?.includes;
      const emptied = Array.isArray(before) && before.length > 0;
      return !(emptied && Array.isArray(level?.includes) && level.includes.length === 0);
    });
  return {
    ...cube,
    [list]: (cube[list] ?? []).filter((member) => member.name !== name),
    ...(policy === undefined ? {} : { access_policy: policy }),
  };
}
