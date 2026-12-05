// Checks a cube's draft, the file as it would be, against the file as published
// (concept/metrics.md#changing-the-model), and says what the draft changes. It compares the two
// files and refuses what it can't show to be safe. Nothing is written here, and Cube runs nothing.
import { isDeepStrictEqual } from "node:util";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { phraseOf } from "../metrics/match-names.ts";
import { usesOf, usesOfGranularity } from "../metrics/uses.ts";
import { peersFlag, personalIn, readersOf, type Peer } from "../metrics/visibility.ts";
import {
  cubesIn,
  membersOf,
  readModel,
  type Located,
  type ModelCube,
  type ModelMember,
} from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { usesMemberInModelSql } from "../model/refs.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import { checkYaml } from "../parse.ts";
import { repoText } from "../repo/files.ts";
import { hashOf, type CubeEditDraft } from "./edit-draft.ts";
import { columnsOf, peersOf, readingOf } from "./reads.ts";

const Fields = Type.Record(Type.String(), Type.Unknown());
type Fields = Static<typeof Fields>;
const FieldList = Type.Array(Fields);
const CubeFile = Type.Intersect([Fields, Type.Object({ cubes: FieldList })]);

const LISTS = [
  ["measures", "metric"],
  ["dimensions", "dimension"],
  ["segments", "segment"],
] as const;
type List = (typeof LISTS)[number][0];

const NO_COMMAND = "Dipper has no command for that yet.";

/** The cube's keys a draft may not change, each with the way to change it. */
const LOCKED = {
  name: "Rename it with model.rename.",
  sql_table: "Change what it reads with cube.change.",
  sql: "Change what it reads with cube.change.",
  extends: `Change what it reads in the client repo. ${NO_COMMAND}`,
  data_source: `Change what it reads in the client repo. ${NO_COMMAND}`,
  joins: "Add a join with cube.join.add, and remove one with cube.join.remove.",
  pre_aggregations: `Change a pre-aggregation in the client repo. ${NO_COMMAND}`,
} as const;

/** The keys of the cube's meta that say what it reads, which cube.change writes. */
const READS = ["date", "sources", "mart", "table", "lookups"];

/** One file's cube: as Dipper reads it, as the file holds it, and everything else in the file. */
interface Side {
  readonly cube: ModelCube;
  readonly raw: Fields;
  readonly rest: unknown;
}

/** What a draft does to one list of the cube's members, by short name. */
interface Diff {
  readonly list: List;
  readonly noun: string;
  readonly added: string[];
  readonly removed: string[];
  readonly retitled: string[];
  readonly changed: string[];
  readonly moved: string[];
}

/** The draft worked out and not yet published. */
export interface CubeEditPlan {
  readonly name: string;
  readonly file: string;
  readonly text: string;
  /** The published file the draft was checked against. */
  readonly checkedInputs: string;
  /** What the draft changes, one sentence for each kind of change. */
  readonly changes: string[];
  /** Each group that sees less, with what it stops seeing. */
  readonly narrows: string[];
  /** What uses each member the draft changes. */
  readonly uses: string[];
  readonly warnings: string[];
  /** What Cube runs: each member the draft adds or changes that a query may name. */
  readonly checks: { readonly what: string; readonly query: CubeQuery }[];
}

const refused = (message: string): CommandError => new CommandError("forbidden", message);
const listOf = (value: unknown): Fields[] => (Value.Check(FieldList, value) ? value : []);
const nameOf = (fields: Fields): string =>
  typeof fields["name"] === "string" ? fields["name"] : "";
const namesIn = (fields: readonly Fields[]): string[] => fields.map(nameOf);

/** The cube as one text of its file holds it. Throws when the text isn't one Dipper can check. */
function sideOf(file: string, text: string, name: string): Side {
  if (/\{%|\{\{|\{#/.test(text)) {
    throw new CommandError(
      "invalid_file",
      `${file} uses Jinja, which Dipper can't check, so it is edited in the client repo. ${NO_COMMAND}`,
    );
  }
  const checked = checkYaml(CubeFile, text);
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_input",
      `${file} wouldn't read as cubes, so the draft stays as it was: ${checked.problems.join("; ")}`,
    );
  }
  const { cubes } = checked.value;
  const raws = cubes.filter((each) => each["name"] === name);
  const [located] = cubesIn(file, text).filter(({ cube }) => cube.name === name);
  const [raw] = raws;
  if (raws.length !== 1 || raw === undefined || located === undefined) {
    throw new CommandError(
      "invalid_input",
      `${file} must hold the cube ${name} once. Rename a cube with model.rename, and remove one with cube.remove.`,
    );
  }
  return {
    cube: located.cube,
    raw,
    rest: { ...checked.value, cubes: cubes.filter((each) => each !== raw) },
  };
}

/** A policy line less the members it lists, which are a draft's to change on a group's line. */
function lineShape(entry: Fields): unknown {
  const { member_level: level, ...rest } = entry;
  if (typeof entry["group"] !== "string" || !Value.Check(Fields, level)) {
    return entry;
  }
  const { includes: _includes, excludes: _excludes, ...other } = level;
  return Object.keys(other).length === 0 ? rest : { ...rest, member_level: other };
}

/** Each part of the file a draft may not change: what it is, its value, and how to change it. */
function lockedIn({ raw, rest }: Side): [what: string, value: unknown, how: string][] {
  const meta = Value.Check(Fields, raw["meta"]) ? raw["meta"] : {};
  const keys = listOf(raw["dimensions"])
    .filter((dimension) => dimension["primary_key"] === true)
    .map(({ name, sql, type }) => ({ name, sql, type }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const policy = Value.Check(FieldList, raw["access_policy"])
    ? raw["access_policy"].map(lineShape)
    : raw["access_policy"];
  return [
    [
      "anything in the file outside the cube",
      rest,
      "Change another cube with a cube.edit of its own, remove one with cube.remove, add one with cube.draft, and change a Cube view with cube.view.draft.",
    ],
    ...Object.entries(LOCKED).map(([key, how]): [string, unknown, string] => [
      `the cube's ${key}`,
      raw[key],
      how,
    ]),
    [
      `what the cube's meta says it reads (${READS.join(", ")})`,
      READS.map((key) => meta[key]),
      "Change its date, sources, mart, and lookups with cube.change.",
    ],
    ["the cube's key", keys, "Change its key with cube.change."],
    [
      "the cube's access policy, beyond the members a group's line lists",
      policy,
      "Change which groups see the cube with cube.access.draft.",
    ],
  ];
}

/** Throws when the draft changes a part of the file that keeps its own command. */
function refuseLocked(before: Side, after: Side): void {
  const now = lockedIn(after);
  lockedIn(before).forEach(([what, value, how], index) => {
    if (!isDeepStrictEqual(value, now[index]?.[1])) {
      throw refused(`cube.edit can't change ${what}, so the draft stays as it was. ${how}`);
    }
  });
}

/**
 * The names that changed place among those in both lists: the fewest whose move explains the new
 * order, so a member added above the rest moves none of them.
 */
function movedIn(before: readonly string[], after: readonly string[]): string[] {
  const kept = after.filter((name) => before.includes(name));
  const at = kept.map((name) => before.indexOf(name));
  // The longest run that keeps its order stays put, and the rest moved.
  const runs: number[][] = [];
  at.forEach((place, index) => {
    const longest = runs
      .filter((_, earlier) => (at[earlier] ?? 0) < place)
      .reduce<number[]>((best, run) => (run.length > best.length ? run : best), []);
    runs.push([...longest, index]);
  });
  const stay = new Set(
    runs.reduce<number[]>((best, run) => (run.length > best.length ? run : best), []),
  );
  return kept.filter((_, index) => !stay.has(index));
}

function diffOf([list, noun]: (typeof LISTS)[number], before: Side, after: Side): Diff {
  const was = new Map(listOf(before.raw[list]).map((each) => [nameOf(each), each]));
  const now = listOf(after.raw[list]);
  const differs = now.filter((each) => {
    const old = was.get(nameOf(each));
    return old !== undefined && !isDeepStrictEqual(old, each);
  });
  const untitled = ({ title: _title, ...rest }: Fields): Fields => rest;
  const sameBut = (each: Fields): boolean =>
    isDeepStrictEqual(untitled(was.get(nameOf(each)) ?? {}), untitled(each));
  return {
    list,
    noun,
    added: namesIn(now.filter((each) => !was.has(nameOf(each)))),
    removed: [...was.keys()].filter((name) => !namesIn(now).includes(name)),
    retitled: namesIn(differs.filter((each) => was.get(nameOf(each))?.["title"] !== each["title"])),
    changed: namesIn(differs.filter((each) => !sameBut(each))),
    moved: movedIn([...was.keys()], namesIn(now)),
  };
}

/** What the draft changes in words, one sentence for each kind of change. */
function changesOf(diffs: readonly Diff[], before: Side, after: Side): string[] {
  const own = [...new Set([...Object.keys(before.raw), ...Object.keys(after.raw)])].filter(
    (key) =>
      !LISTS.some(([list]) => list === key) && !isDeepStrictEqual(before.raw[key], after.raw[key]),
  );
  const said = diffs.flatMap(({ noun, ...diff }) =>
    (
      [
        ["Adds", diff.added],
        ["Removes", diff.removed],
        ["Retitles", diff.retitled],
        ["Changes", diff.changed],
        ["Moves", diff.moved],
      ] as const
    )
      .filter(([, names]) => names.length > 0)
      .map(
        ([verb, names]) =>
          `${verb} the ${noun}${names.length === 1 ? "" : "s"} ${names.join(", ")}.`,
      ),
  );
  return [...said, ...(own.length === 0 ? [] : [`Changes the cube's own ${own.join(", ")}.`])];
}

/** The groups the cube's policy names. Throws for a line with no group, which Dipper can't weigh. */
function groupsOf(cube: ModelCube): string[] {
  if (cube.access_policy?.some(({ group }) => group === undefined) === true) {
    throw new CommandError(
      "invalid_file",
      `The ${cube.name} cube's access policy has a line with no group, so Dipper can't tell who would see what a draft changes. Change the cube in the client repo. ${NO_COMMAND}`,
    );
  }
  return cube.access_policy === undefined
    ? [EVERYONE]
    : [...new Set(cube.access_policy.flatMap(({ group }) => group ?? []))];
}

/** Whether a group can query the member: by the cube's and its own public flag, and the policy. */
const shown = (cube: ModelCube, member: ModelMember | undefined, group: string): boolean =>
  member !== undefined &&
  cube.public !== false &&
  // Cube leaves a key out of what a query may name unless the key says it is public.
  (member.public ?? member.primary_key !== true) &&
  sees(cube, group, member.name);

const memberIn = (cube: ModelCube, name: string): ModelMember | undefined =>
  membersOf(cube).find((member) => member.name === name);

/** A member a group stops seeing. */
interface Lost {
  readonly group: string;
  readonly member: string;
}

/** What each group stops seeing. Throws when a group would see more of a member the cube has. */
function narrowedBy(before: ModelCube, after: ModelCube): Lost[] {
  const pairs = groupsOf(after).flatMap((group) =>
    membersOf(after)
      .filter(({ name }) => memberIn(before, name) !== undefined)
      .map((member) => ({
        group,
        member: member.name,
        was: shown(before, memberIn(before, member.name), group),
        is: shown(after, member, group),
      })),
  );
  const wider = pairs.filter(({ was, is }) => is && !was);
  if (wider.length > 0) {
    throw refused(
      `cube.edit never shows a group more of what the cube has, so the draft stays as it was: ${wider.map(({ group, member }) => `${group} would see ${after.name}.${member}`).join(", ")}. Show one metric or dimension to more groups with its own draft, and the whole cube with cube.access.draft.`,
    );
  }
  return pairs.filter(({ was, is }) => was && !is);
}

/** Every string a member holds under a key named sql, wherever Cube lets it write one. */
function sqlIn(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    return key === "sql" ? [value] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((each) => sqlIn(each));
  }
  return Value.Check(Fields, value)
    ? Object.entries(value).flatMap(([name, each]) => sqlIn(each, name))
    : [];
}

/** The finished cube's members, each with the SQL it holds and the other members that SQL names. */
function readsIn(after: Side): Map<string, { sql: string[]; refs: string[] }> {
  const all = LISTS.flatMap(([list]) => listOf(after.raw[list]));
  return new Map(
    all.map((each) => {
      const sql = sqlIn(each);
      const refs = namesIn(all).filter(
        (member) =>
          member !== nameOf(each) &&
          sql.some((text) =>
            usesMemberInModelSql(text, { cube: after.cube.name, member, granularities: [] }, true),
          ),
      );
      return [nameOf(each), { sql, refs }];
    }),
  );
}

/** The member and every member it reads, through as many members as it takes. */
function reachOf(name: string, reads: ReturnType<typeof readsIn>): string[] {
  const seen = [name];
  for (const each of seen) {
    seen.push(...(reads.get(each)?.refs ?? []).filter((ref) => !seen.includes(ref)));
  }
  return seen;
}

/** What tells whether a member may read what it reads. */
interface Guard {
  readonly before: ModelCube;
  readonly after: ModelCube;
  readonly reads: ReturnType<typeof readsIn>;
  /** The published cube and the other cubes on its marts, which say who sees each column. */
  readonly peers: readonly Peer[];
  /** The cube's columns that dbt flags as personal, and all of them: none where Dipper can't tell. */
  readonly columns: readonly { readonly name: string; readonly pii?: boolean | undefined }[];
}

/** The members to check: new, or with new SQL or a new pii flag, and each that reads one of those. */
function affectedIn({ before, after, reads }: Guard, was: Side, now: Side): string[] {
  const sqlOf = (side: Side, name: string): string[] =>
    sqlIn(LISTS.flatMap(([list]) => listOf(side.raw[list])).find((each) => nameOf(each) === name));
  const direct = membersOf(after)
    .filter(({ name, meta }) => {
      const old = memberIn(before, name);
      return (
        old === undefined ||
        isPersonal(old.meta) !== isPersonal(meta) ||
        !isDeepStrictEqual(sqlOf(was, name), sqlOf(now, name))
      );
    })
    .map(({ name }) => name);
  return [...reads.keys()].filter((name) =>
    reachOf(name, reads).some((each) => direct.includes(each)),
  );
}

/** What a member reads: the members it reaches, itself first, and the cube's columns their SQL names. */
interface Reach {
  readonly name: string;
  readonly members: readonly string[];
  readonly columns: Guard["columns"];
}

function reachIn({ reads, columns }: Guard, name: string): Reach {
  const members = reachOf(name, reads);
  const words = members
    .flatMap((each) => reads.get(each)?.sql ?? [])
    .join(" ")
    .toLowerCase()
    .split(/[^a-z0-9_]+/);
  return {
    name,
    members,
    columns: columns.filter((column) => words.includes(column.name.toLowerCase())),
  };
}

/** Whether the group can query a member that reads the column, in each cube that reads it at all. */
const columnShown = (peers: readonly Peer[], group: string, column: string): boolean =>
  peers.every(({ cube, nameOf: named }) => {
    const name = named(column);
    const readers = name === undefined ? [] : readersOf(cube, name);
    return readers.length === 0 || readers.some((each) => shown(cube, memberIn(cube, each), group));
  });

/** Why a group that would see the member may not, or nothing when every group may. */
function keptFrom({ before, after, peers }: Guard, reach: Reach): string | undefined {
  const { name } = reach;
  for (const group of groupsOf(after).filter((each) => shown(after, memberIn(after, name), each))) {
    const member = reach.members.find((each) => {
      const old = memberIn(before, each);
      return each !== name && old !== undefined && !shown(before, old, group);
    });
    const column = reach.columns.find((each) => !columnShown(peers, group, each.name));
    const read =
      member === undefined ? column && `the column ${column.name}` : `${after.name}.${member}`;
    if (read !== undefined) {
      return `${group} would see ${after.name}.${name}, which reads ${read}, and the model keeps that from ${group}.`;
    }
  }
  return undefined;
}

/** Why the member may not read the customer details it reads, or nothing when it may or reads none. */
function unflagged({ before, after, peers }: Guard, reach: Reach): string | undefined {
  const { name } = reach;
  // A flag the member had counts too, so a draft never takes one off.
  const personal =
    reach.members.some(
      (each) =>
        isPersonal(memberIn(before, each)?.meta) ||
        (each !== name && isPersonal(memberIn(after, each)?.meta)),
    ) ||
    reach.columns.some(
      (column) =>
        column.pii === true ||
        personalIn(before, [column.name]).length > 0 ||
        peersFlag(peers, column.name),
    );
  const flagged = (after.dimensions ?? []).some(
    (dimension) => dimension.name === name && isPersonal(dimension.meta),
  );
  return personal && !flagged
    ? `${after.name}.${name} reads customer details (pii: true in dbt or the model). A dimension that reads them keeps meta.pii: true, and a metric or a segment can't read them.`
    : undefined;
}

/** The dbt project's marts, or none where the repo has no dbt project. A broken one still throws. */
async function martsIn(repoDir: string): Promise<Mart[]> {
  try {
    return await readRelations(repoDir);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_found") {
      return [];
    }
    throw error;
  }
}

/** Warns where Dipper can't tell the cube's columns. Throws when a member reads what it may not. */
async function refuseHidden(
  context: Context,
  model: readonly Located[],
  before: Side,
  after: Side,
): Promise<string[]> {
  const reading = readingOf(before.cube);
  const mart = columnsOf(before.cube, await martsIn(context.repoDir));
  const guard: Guard = {
    before: before.cube,
    after: after.cube,
    reads: readsIn(after),
    peers: [
      { cube: before.cube, nameOf: (column) => column },
      ...(reading === undefined ? [] : peersOf(model, reading)),
    ],
    columns: mart?.columns ?? [],
  };
  const problems = affectedIn(guard, before, after).flatMap((name) => {
    const reach = reachIn(guard, name);
    return keptFrom(guard, reach) ?? unflagged(guard, reach) ?? [];
  });
  if (problems.length > 0) {
    throw refused(`${problems.join(" ")} The draft stays as it was.`);
  }
  return mart === undefined
    ? [
        `Dipper can't tell which columns the ${before.cube.name} cube has, so it checked only the members the draft names, and no column a group is kept from. Check that by hand.`,
      ]
    : [];
}

/** Keys whose text never names a member by its name alone. */
const WORDS = new Set(["name", "title", "description", "type", "format", "meta"]);

/**
 * Whether a value names one of these outside SQL, as a metric's drill_members names dimensions.
 * A granularity is looked for in SQL too, which the search for a member's uses doesn't read for one.
 */
function mentions(value: unknown, wanted: readonly string[], sql: "skip" | "read" | "in"): boolean {
  if (typeof value === "string") {
    return sql === "in" ? wanted.some((each) => value.includes(each)) : wanted.includes(value);
  }
  if (Array.isArray(value)) {
    return value.some((each) => mentions(each, wanted, sql));
  }
  return (
    Value.Check(Fields, value) &&
    Object.entries(value).some(([key, each]) =>
      key === "sql"
        ? sql !== "skip" && mentions(each, wanted, "in")
        : !WORDS.has(key) && mentions(each, wanted, sql),
    )
  );
}

/** What of the finished model names the member this way: other members, or a cube itself. */
function namedIn(
  next: readonly Located[],
  home: string,
  name: string,
  sql: "skip" | "read" = "skip",
): string[] {
  return next.flatMap(({ cube }) => {
    const wanted = [`${home}.${name}`, ...(cube.name === home ? [name, `CUBE.${name}`] : [])];
    const { measures = [], dimensions = [], segments = [], access_policy: _policy, ...own } = cube;
    const members = [...measures, ...dimensions, ...segments]
      .filter((each) => `${cube.name}.${each.name}` !== `${home}.${name}`)
      .filter((each) => mentions(each, wanted, sql))
      .map((each) => `${cube.name}.${each.name}`);
    return [...members, ...(mentions(own, wanted, sql) ? [`the cube ${cube.name}`] : [])];
  });
}

interface Searched {
  readonly context: Context;
  readonly model: readonly Located[];
  /** The model once the draft is published. */
  readonly next: readonly Located[];
}

/** Everything that uses the cube's member: apps, hubs, stores, and the finished model. */
async function usesIn({ context, model, next }: Searched, cube: string, name: string) {
  const found = await usesOf(context, model, `${cube}.${name}`, next);
  return [...new Set([...found, ...namedIn(next, cube, name)])];
}

/** Throws when something uses a member the draft removes, hides from a group, or takes a granularity from. */
async function refuseUsed(
  searched: Searched,
  { before, after }: { readonly before: ModelCube; readonly after: ModelCube },
  { diffs, narrowed }: { readonly diffs: readonly Diff[]; readonly narrowed: readonly Lost[] },
): Promise<void> {
  const full = (name: string): string => `${after.name}.${name}`;
  const lost = [
    ...diffs.flatMap(({ removed }) => removed.map((name) => ({ name, how: "removed" }))),
    ...[...new Set(narrowed.map(({ member }) => member))].map((name) => ({
      name,
      how: "hidden from a group that sees it",
    })),
  ];
  const whole = await Promise.all(
    lost.map(async ({ name, how }) => ({
      what: `${full(name)} can't be ${how}`,
      uses: await usesIn(searched, after.name, name),
    })),
  );
  const grains = (after.dimensions ?? []).flatMap(({ name, granularities = [] }) =>
    (memberIn(before, name)?.granularities ?? [])
      .filter((old) => !granularities.some((kept) => kept.name === old.name))
      .map((old) => ({ name, granularity: old.name })),
  );
  const parts = await Promise.all(
    grains.map(async ({ name, granularity }) => ({
      what: `${full(name)} can't lose ${granularity}`,
      uses: [
        ...(await usesOfGranularity(searched.context, full(name), granularity)),
        ...namedIn(searched.next, after.name, `${name}.${granularity}`, "read"),
      ],
    })),
  );
  const used = [...whole, ...parts].filter(({ uses }) => uses.length > 0);
  if (used.length > 0) {
    throw new CommandError(
      "conflict",
      `${used.map(({ what, uses }) => `${what}: it is used by ${uses.join(", ")}.`).join(" ")} The draft stays as it was. Change what uses it first, or rename it with model.rename, which changes every use.`,
    );
  }
}

const Unlisted = Type.Object({ unlisted: Type.Literal(true) });

/** Throws when a metric's title that the draft adds or changes is another listed metric's. */
function refuseSharedTitles(next: readonly Located[], before: ModelCube, after: ModelCube): void {
  const listed = next.flatMap(({ cube }) =>
    (cube.public === false ? [] : (cube.measures ?? []))
      .filter(({ public: open, meta }) => open !== false && !Value.Check(Unlisted, meta))
      // Cube titles a metric with none by its name.
      .map(({ name, title }) => ({
        name: `${cube.name}.${name}`,
        title: title ?? name.replaceAll("_", " "),
        given: title,
      })),
  );
  const own = listed.filter((each) => each.name.startsWith(`${after.name}.`));
  for (const { name, title, given } of own) {
    const old = (before.measures ?? []).find((each) => `${after.name}.${each.name}` === name);
    const same = listed.find(
      (other) => other.name !== name && phraseOf(other.title) === phraseOf(title),
    );
    if (same !== undefined && (old === undefined || old.title !== given)) {
      throw new CommandError(
        "conflict",
        `${same.name} is already titled "${same.title}", so ${name} can't be. A title names one metric. Pick another.`,
      );
    }
  }
}

/** What Cube runs: each member the draft adds, changes, or retitles that some group can query. */
function checksOf(after: ModelCube, diffs: readonly Diff[]): CubeEditPlan["checks"] {
  const open = (member: ModelMember | undefined): boolean =>
    groupsOf(after).some((group) => shown(after, member, group));
  const [measure] = (after.measures ?? []).filter(open);
  const [dimension] = (after.dimensions ?? []).filter(open);
  const base: CubeQuery | undefined = measure
    ? { measures: [`${after.name}.${measure.name}`], limit: 1 }
    : dimension && { dimensions: [`${after.name}.${dimension.name}`], limit: 1 };
  return diffs.flatMap(({ list, added, changed, retitled }) =>
    [...new Set([...added, ...changed, ...retitled])]
      .filter((name) => open(memberIn(after, name)))
      .flatMap((name) => {
        const what = `${after.name}.${name}`;
        const query: CubeQuery | undefined =
          list === "measures"
            ? { measures: [what], limit: 1 }
            : list === "dimensions"
              ? { dimensions: [what], limit: 1 }
              : base && { ...base, segments: [what] };
        if (query === undefined) {
          throw new CommandError(
            "invalid_input",
            `Cube can't run the segment ${what}: the cube has no metric or dimension a query may name to run it with. Make one public in the same draft.`,
          );
        }
        return [{ what, query }];
      }),
  );
}

/** What uses each member the draft changes and keeps, so the person knows what will show it. */
async function usesOfChanged(
  searched: Searched,
  cube: string,
  diffs: readonly Diff[],
): Promise<string[]> {
  const kept = diffs.flatMap(({ retitled, changed, moved }) => [...retitled, ...changed, ...moved]);
  const found = await Promise.all(
    [...new Set(kept)].map(async (name) => {
      const uses = await usesIn(searched, cube, name);
      return uses.length === 0 ? [] : [`${cube}.${name} is used by ${uses.join(", ")}.`];
    }),
  );
  return found.flat();
}

/**
 * The model, and in it the cube's file as the draft started from it. Throws when the file changed
 * since. The file is compared before the model is read, so one that no longer reads is stale too.
 */
export async function liveOf(
  context: Context,
  { cube: name, file, base }: CubeEditDraft,
): Promise<{ model: Located[]; live: Located }> {
  const stale = hashOf((await repoText(context.repoDir, file)) ?? "") !== base;
  const model = stale ? [] : await readModel(context.repoDir);
  const live = model.find((each) => each.cube.name === name && each.file === file);
  if (live === undefined) {
    throw new CommandError(
      "conflict",
      `${file} changed after the draft of ${name} started, so the draft no longer fits it. Discard the draft with draft.discard, read the cube again with cube.get, and make the changes again.`,
    );
  }
  return { model, live };
}

/** The draft's change, checked against the model as it is now. Throws when it can't be published. */
export async function planCubeEdit(context: Context, draft: CubeEditDraft): Promise<CubeEditPlan> {
  const { cube: name, file, text } = draft;
  const { model, live } = await liveOf(context, draft);
  if (text === live.text) {
    throw new CommandError("invalid_input", `The draft of ${name} changes nothing in ${file}.`);
  }
  const before = sideOf(file, live.text, name);
  const after = sideOf(file, text, name);
  refuseLocked(before, after);
  const edits = new Map([[file, text]]);
  const searched = { context, model, next: await readModel(context.repoDir, edits) };
  const diffs = LISTS.map((list) => diffOf(list, before, after));
  const narrowed = narrowedBy(before.cube, after.cube);
  const warnings = await refuseHidden(context, model, before, after);
  await refuseUsed(searched, { before: before.cube, after: after.cube }, { diffs, narrowed });
  refuseSharedTitles(searched.next, before.cube, after.cube);
  await refuseBrokenViews(context.repoDir, edits);
  return {
    name,
    file,
    text,
    checkedInputs: draft.base,
    changes: changesOf(diffs, before, after),
    narrows: Object.entries(Object.groupBy(narrowed, ({ group }) => group)).map(
      ([group, lost = []]) =>
        `${group} stops seeing ${lost.map(({ member }) => `${name}.${member}`).join(", ")}.`,
    ),
    uses: await usesOfChanged(searched, name, diffs),
    warnings,
    checks: checksOf(after.cube, diffs),
  };
}
