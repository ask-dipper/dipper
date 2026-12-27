// Which numbers a draft of a cube's file moves, and why the rest of what it changes has none
// (concept/metrics.md#changing-the-model), read from the model's files alone. Cube then runs what
// this names, now and as drafted (edit-numbers.ts).
import { isDeepStrictEqual } from "node:util";
import { modelDate } from "../model/primary-date.ts";
import { sqlOf, type Located, type ModelCube, type ModelMember } from "../model/model.ts";
import { cubePrefixPattern, granularitiesOf, usesMemberInModelSql } from "../model/refs.ts";
import { listOf, LISTS, type Diff, type Side } from "./edit-diff.ts";
import type { ChangedNumbers } from "./edit-told.ts";

/** What the draft does to one cube of the file. A cube it adds has no before, and one it removes no after. */
interface Sides {
  readonly before: Side | undefined;
  readonly after: Side | undefined;
}

export interface CubePair extends Sides {
  readonly diffs: readonly Diff[];
}

/** Metrics to run as the model is now, as drafted, or both, each by the date its cube has there. */
export interface Move extends Pick<ChangedNumbers, "cube" | "change" | "segment"> {
  /** The metrics' full names. For a segment, those it may be counted by, the best first. */
  readonly metrics: string[];
  readonly dates: { readonly before: string | undefined; readonly after: string | undefined };
}

/** What a draft moves, and a sentence for each part of it that has no numbers. */
export interface Moves {
  readonly moves: Move[];
  readonly without: string[];
}

/** The cube's own keys that say nothing of how its rows are read or its metrics calculated. */
const WORDS = new Set(["name", "title", "description", "public", "meta", "refresh_key"]);
/** Those that count only when a query crosses a join, or that decide who asks. */
const APART = new Set(["joins", "access_policy"]);

/** The most metrics one move shows, and the most moves, so a change to a large cube asks Cube for little. */
const MOST_METRICS = 12;
const MOST_MOVES = 12;
/** The most names one sentence lists. */
const MOST_NAMED = 12;

/** Names in one sentence, with the rest counted. */
function named(names: readonly string[]): string {
  const rest = names.length - MOST_NAMED;
  const listed = names.slice(0, MOST_NAMED).join(", ");
  return rest > 0 ? `${listed}, and ${String(rest)} more` : listed;
}

const full = (cube: string, names: readonly string[]): string[] =>
  names.map((name) => `${cube}.${name}`);

const differs = ({ before, after }: CubePair, key: string): boolean =>
  !isDeepStrictEqual(before?.raw[key], after?.raw[key]);

const cubeOf = ({ before, after }: CubePair): string => (after ?? before)?.cube.name ?? "";

/** Whether the change reaches every row the cube reads, or the date its metrics are counted by. */
function whole(pair: CubePair): boolean {
  const { before, after } = pair;
  if (before === undefined || after === undefined) {
    return false;
  }
  const lists = new Set<string>(LISTS.map(([list]) => list));
  const read = [...new Set([...Object.keys(before.raw), ...Object.keys(after.raw)])].some(
    (key) => !lists.has(key) && !WORDS.has(key) && !APART.has(key) && differs(pair, key),
  );
  // A policy that keeps a group to some rows changes what every metric counts for it.
  const rows =
    differs(pair, "access_policy") &&
    [before, after].some(({ raw }) =>
      listOf(raw["access_policy"]).some((policy) => "row_level" in policy || "rowLevel" in policy),
    );
  return read || rows || modelDate(before.cube) !== modelDate(after.cube);
}

/** What a draft changes itself, before what reads it is followed. */
interface Seeds {
  readonly cubes: Set<string>;
  readonly members: Set<string>;
}

interface Named {
  readonly cube: ModelCube;
  readonly member: ModelMember;
  readonly name: string;
}

/** Both {products.cost} (a member) and {products}.cost (a raw column) read products. */
function readsCube(names: readonly string[]): (sql: string) => boolean {
  const prefix = cubePrefixPattern(names);
  return (sql) => prefix.test(sql.replace(/\{(\w+)\}\./g, "$1."));
}

/** Every member of the model as drafted whose own SQL reads what changes, and theirs in turn. */
function reachedFrom(model: readonly ModelCube[], { cubes, members }: Seeds): Seeds {
  const wholes = new Set(cubes);
  const reached = new Set(members);
  const all: Named[] = model.flatMap((cube) =>
    LISTS.flatMap(([list]) =>
      (cube[list] ?? []).map((member) => ({ cube, member, name: `${cube.name}.${member.name}` })),
    ),
  );
  const reads = ({ cube, member }: Named, target: Named): boolean =>
    sqlOf(member).some(
      (sql) =>
        sql.includes(target.member.name) &&
        usesMemberInModelSql(
          sql,
          {
            cube: target.cube.name,
            member: target.member.name,
            granularities: granularitiesOf(target.member),
          },
          cube.name === target.cube.name,
        ),
    );
  const isDate = ({ cube, name }: Named): boolean => modelDate(cube) === name;
  let targets = all.filter(({ name }) => reached.has(name));
  for (;;) {
    for (const { cube } of targets.filter(isDate)) {
      wholes.add(cube.name);
    }
    const inWhole = wholes.size === 0 ? undefined : readsCube([...wholes]);
    const readsOne = (each: Named): boolean => targets.some((target) => reads(each, target));
    const found = all.filter(
      (each) =>
        !reached.has(each.name) &&
        (wholes.has(each.cube.name) ||
          (inWhole !== undefined && sqlOf(each.member).some(inWhole)) ||
          readsOne(each)),
    );
    if (found.length === 0) {
      return { cubes: wholes, members: reached };
    }
    for (const { name } of found) {
      reached.add(name);
    }
    // What reads any of a whole cube is found by the cube's name, so only the rest are looked for.
    targets = found.filter(({ cube }) => !wholes.has(cube.name));
  }
}

/** Members whose SQL reads through a join the draft adds, changes, or removes. */
function throughJoins({ before, after }: CubePair): string[] {
  const names = [...(before?.cube.joins ?? []), ...(after?.cube.joins ?? [])]
    .map(({ name }) => name)
    .filter((name) => {
      const [was, now] = [before, after].map((side) =>
        side?.cube.joins?.find((join) => join.name === name),
      );
      return !isDeepStrictEqual(was, now);
    });
  if (names.length === 0 || after === undefined) {
    return [];
  }
  const joined = readsCube(names);
  const { cube } = after;
  return LISTS.flatMap(([list]) => cube[list] ?? [])
    .filter((member) => sqlOf(member).some(joined))
    .map(({ name }) => `${cube.name}.${name}`);
}

const datesOf = ({ before, after }: Sides): Move["dates"] => {
  const was = before && modelDate(before.cube);
  const now = after && modelDate(after.cube);
  // A cube that counts by a date on one side only is compared over all time, the same on both.
  const both =
    before === undefined || after === undefined || (was === undefined) === (now === undefined);
  return both ? { before: was, after: now } : { before: undefined, after: undefined };
};

/** The metrics a segment may be counted by: a count of rows first, and those the draft leaves alone. */
function countedBy(cube: ModelCube | undefined, measures: Diff | undefined): string[] {
  if (cube === undefined) {
    return [];
  }
  const touched = new Set([...(measures?.recalculated ?? []), ...(measures?.added ?? [])]);
  const rank = ({ name, type }: ModelMember): number =>
    (touched.has(name) ? 2 : 0) + (type === "count" ? 0 : 1);
  return (cube.measures ?? [])
    .toSorted((a, b) => rank(a) - rank(b))
    .map(({ name }) => `${cube.name}.${name}`);
}

/** The metrics and segments the draft itself changes, adds, and removes in one cube. */
function ownMoves(pair: CubePair): Move[] {
  const cube = cubeOf(pair);
  const dates = datesOf(pair);
  const { diffs } = pair;
  const measures = diffs.find(({ list }) => list === "measures");
  const segments = diffs.find(({ list }) => list === "segments");
  return (["changed", "added", "removed"] as const).flatMap((change): Move[] => {
    const key = change === "changed" ? "recalculated" : change;
    const metrics = full(cube, measures?.[key] ?? []);
    const filters = full(cube, segments?.[key] ?? []);
    const side = change === "removed" ? pair.before : pair.after;
    const by = filters.length === 0 ? [] : countedBy(side?.cube, measures);
    return [
      ...(metrics.length === 0 ? [] : [{ cube, change, metrics, dates }]),
      ...filters.map((segment) => ({
        cube,
        change,
        segment,
        metrics: by,
        dates,
      })),
    ];
  });
}

/** What the draft doesn't change itself, and moves by changing what it reads. */
function reachedMoves(
  pairs: readonly CubePair[],
  { now, next }: { readonly now: readonly ModelCube[]; readonly next: readonly ModelCube[] },
  reached: Seeds,
): Move[] {
  const own = new Set(ownMemberNames(pairs));
  return next.flatMap((cube): Move[] => {
    const before = now.find(({ name }) => name === cube.name);
    const kept = (list: "measures" | "segments"): string[] => {
      const was = new Set((before?.[list] ?? []).map(({ name }) => name));
      const names = (cube[list] ?? [])
        .filter((each) => each.public !== false && was.has(each.name))
        .map(({ name }) => `${cube.name}.${name}`);
      return names.filter((name) => reached.members.has(name) && !own.has(name));
    };
    const metrics = kept("measures");
    const segments = kept("segments");
    const by = segments.length === 0 ? [] : countedBy(cube, undefined);
    const pair = { before: before && { cube: before, raw: {} }, after: { cube, raw: {} } };
    const base = { cube: cube.name, change: "reached" as const, dates: datesOf(pair) };
    return [
      ...(metrics.length === 0 ? [] : [{ ...base, metrics }]),
      ...segments.map((segment) => ({ ...base, segment, metrics: by })),
    ];
  });
}

/** The moves a preview has Cube run, the draft's own first, and what is left out. */
function bounded(moves: readonly Move[]): Moves {
  const run = moves.slice(0, MOST_MOVES);
  const over = ({ segment, metrics }: Move): string[] =>
    segment === undefined ? metrics.slice(MOST_METRICS) : [];
  const left = [
    ...run.flatMap(over),
    ...moves.slice(MOST_MOVES).flatMap(({ segment, metrics }) => segment ?? metrics),
  ];
  return {
    moves: run.map((move) =>
      move.segment === undefined ? { ...move, metrics: move.metrics.slice(0, MOST_METRICS) } : move,
    ),
    without:
      left.length === 0
        ? []
        : [
            `Preview limit reached. Not shown: ${named(left)}. Use query.run for published values and draft.query for draft values.`,
          ],
  };
}

/** Each member the draft changes, adds, or removes itself. */
function ownMemberNames(pairs: readonly CubePair[]): string[] {
  return pairs.flatMap((pair) =>
    pair.diffs.flatMap(({ recalculated, added, removed }) =>
      full(cubeOf(pair), [...recalculated, ...added, ...removed]),
    ),
  );
}

/** Why the dimensions and new titles in one cube have no numbers. */
function membersWithout(pair: CubePair): string[] {
  const cube = cubeOf(pair);
  const { diffs } = pair;
  const dimensions = diffs.find(({ list }) => list === "dimensions");
  const titled = diffs.flatMap(({ retitled, changed }) =>
    full(
      cube,
      retitled.filter((name) => !changed.includes(name)),
    ),
  );
  const details = diffs.flatMap(({ changed, recalculated }) =>
    full(
      cube,
      changed.filter((name) => !recalculated.includes(name)),
    ),
  );
  const reasons: string[] = [];
  if (details.length > 0) {
    reasons.push(
      `Only the wording, format, metadata, or visibility changed for ${named(details)}. The calculation stayed the same.`,
    );
  }
  if (dimensions !== undefined) {
    const changed = full(cube, [...dimensions.recalculated, ...dimensions.added]);
    if (changed.length > 0) {
      const what = changed.length === 1 ? "is a dimension" : "are dimensions";
      reasons.push(
        `${named(changed)} ${what}. Use draft.query to split a metric by the new values.`,
      );
    }
    if (dimensions.removed.length > 0) {
      reasons.push(
        `Removed dimensions have no numbers of their own: ${named(full(cube, dimensions.removed))}.`,
      );
    }
  }
  if (titled.length > 0) {
    reasons.push(`${named(titled)} only ${titled.length === 1 ? "gets" : "get"} another title.`);
  }
  return reasons;
}

/** Why the joins, key, and policy the draft changes in one cube have no numbers. */
function cubeWithout(pair: CubePair): string[] {
  if (pair.before === undefined || pair.after === undefined) {
    return [];
  }
  const cube = cubeOf(pair);
  const crosses = [
    ...(differs(pair, "joins") ? ["joins"] : []),
    ...(keyChanges(pair) ? ["key"] : []),
  ];
  return [
    ...(crosses.length === 0
      ? []
      : [
          `The ${crosses.join(" and ")} of ${cube} can affect queries across cubes. Use draft.query to check a breakdown or filter from another cube.`,
        ]),
    ...(differs(pair, "access_policy") || differs(pair, "public")
      ? [`The draft changes who can see ${cube}. The preview only shows numbers for your groups.`]
      : []),
  ];
}

function keyChanges({ before, after }: CubePair): boolean {
  const key = (side: Side | undefined) =>
    (side?.cube.dimensions ?? [])
      .filter((dimension) => dimension.primary_key === true)
      .map(({ name, sql, type }) => ({ name, sql, type }));
  return !isDeepStrictEqual(key(before), key(after));
}

/** Cubes that take members from one the draft moves, which Dipper doesn't follow. */
function extending(next: readonly ModelCube[], reached: Seeds): string[] {
  const moved = new Set([
    ...reached.cubes,
    ...[...reached.members].map((name) => name.split(".")[0] ?? ""),
  ]);
  return next.flatMap(({ name, extends: parent }) =>
    parent !== undefined && moved.has(parent) && !reached.cubes.has(name)
      ? [`${name} extends ${parent}. The preview doesn’t compare inherited members.`]
      : [],
  );
}

/** What the draft moves in the model, from each cube of the file it adds, changes, or removes. */
export function movesOf(
  pairs: readonly CubePair[],
  { now, next }: { readonly now: readonly Located[]; readonly next: readonly ModelCube[] },
): Moves {
  const reached = reachedFrom(next, {
    cubes: new Set(pairs.filter(whole).map(cubeOf)),
    members: new Set([
      ...pairs.flatMap((pair) =>
        pair.diffs.flatMap(({ recalculated }) => full(cubeOf(pair), recalculated)),
      ),
      ...pairs.flatMap(throughJoins),
    ]),
  });
  const cubes = now.map(({ cube }) => cube);
  const { moves, without } = bounded([
    ...pairs.flatMap(ownMoves),
    ...reachedMoves(pairs, { now: cubes, next }, reached),
  ]);
  return {
    moves,
    without: [
      ...pairs.flatMap(membersWithout),
      ...pairs.flatMap(cubeWithout),
      ...without,
      ...extending(next, reached),
    ],
  };
}
