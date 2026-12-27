// Reads a cube's file as published and as drafted, and says what the draft changes in it, member
// by member (concept/metrics.md#changing-the-model).
import { isDeepStrictEqual } from "node:util";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { cubesOf, membersOf, type ModelCube, type ModelMember } from "../model/model.ts";
import { checkRead, readYaml } from "../parse.ts";

export const Fields = Type.Record(Type.String(), Type.Unknown());
export type Fields = Static<typeof Fields>;
const FieldList = Type.Array(Fields);
const CubeFile = Type.Intersect([Fields, Type.Object({ cubes: FieldList })]);

export const LISTS = [
  ["measures", "metric"],
  ["dimensions", "dimension"],
  ["segments", "segment"],
] as const;
type List = (typeof LISTS)[number][0];

/** One version of the file, its cubes and views, and the part outside the drafted cube. */
export interface FileSide {
  readonly cubes: readonly ModelCube[];
  readonly views: readonly Fields[];
  readonly rest: Fields;
  /** The cube with this name, or nothing when the text holds none. */
  readonly pick: (name: string) => ModelCube | undefined;
  /** The cube that is drafted. Throws when the text doesn't hold it once. */
  readonly drafted: () => ModelCube;
}

/** What a draft does to one list of the cube's members, by short name. */
export interface Diff {
  readonly list: List;
  readonly noun: string;
  readonly added: string[];
  readonly removed: string[];
  readonly retitled: string[];
  readonly changed: string[];
  /** Changed members whose calculation, not just wording, formatting, or visibility, differs. */
  readonly recalculated: string[];
  readonly moved: string[];
}

const listOf = (value: unknown): Fields[] => (Value.Check(FieldList, value) ? value : []);
export const nameOf = (fields: Fields): string =>
  typeof fields["name"] === "string" ? fields["name"] : "";
export const memberIn = (cube: ModelCube, name: string): ModelMember | undefined =>
  membersOf(cube).find((member) => member.name === name);

/** Throws when something uses a member the draft would remove, ending with what to do about it. */
export function refuseInUse(
  gone: readonly { readonly name: string; readonly uses: readonly string[] }[],
  advice: string,
): void {
  const said = gone
    .filter(({ uses }) => uses.length > 0)
    .map(({ name, uses }) => `${name} can't be removed: it is used by ${uses.join(", ")}.`);
  if (said.length > 0) {
    throw new CommandError("conflict", `${said.join(" ")} The draft stays as it was. ${advice}`);
  }
}

/** One text of the file. Throws when it isn't one Dipper can read. */
export function sideOf(file: string, text: string, name: string): FileSide {
  if (/\{%|\{\{|\{#/.test(text)) {
    throw new CommandError(
      "invalid_file",
      `${file} uses Jinja. cube.edit can change only plain YAML, not templates.`,
    );
  }
  const read = readYaml(text);
  const checked = checkRead(CubeFile, read);
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_input",
      `${file} wouldn't read as cubes, so the draft stays as it was: ${checked.problems.join("; ")}`,
    );
  }
  // Validation keeps unfamiliar keys, so the same cube serves the diff and the preview.
  const cubes = cubesOf(file, read);
  const pick = (wanted: string) => cubes.find((each) => each.name === wanted);
  const others = cubes.filter((each) => each.name !== name);
  return {
    cubes,
    views: listOf(checked.value["views"]),
    rest: { ...checked.value, cubes: others },
    pick,
    drafted: () => {
      const side = pick(name);
      if (side === undefined || cubes.length - others.length !== 1) {
        throw new CommandError(
          "invalid_input",
          `${file} must hold the cube ${name} once. Rename a cube with model.rename, and remove one with cube.remove.`,
        );
      }
      return side;
    },
  };
}

/** A member in the draft and the rest of a run still in the published order. */
interface Run {
  readonly index: number;
  readonly place: number;
  readonly rest: Run | undefined;
}

/**
 * A longest increasing subsequence of published positions stays put. Work backwards
 * so equally long runs keep the earlier draft member, as the preview always has.
 */
function movedIn(before: readonly string[], after: readonly string[]): string[] {
  if (isDeepStrictEqual(before, after)) {
    return [];
  }
  const places = new Map(before.map((name, index) => [name, index]));
  // For each length, keep the run whose first member was furthest down the old list.
  // These first positions decrease with length. Find the longest run we can prepend to.
  const runs: Run[] = [];
  for (let index = after.length - 1; index >= 0; index -= 1) {
    const name = after[index];
    const place = name === undefined ? undefined : places.get(name);
    if (place === undefined) {
      continue;
    }
    let low = 0;
    let high = runs.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if ((runs[mid]?.place ?? -1) > place) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    runs[low] = { index, place, rest: runs[low - 1] };
  }
  const stay = new Set<number>();
  for (let run = runs.at(-1); run !== undefined; run = run.rest) {
    stay.add(run.index);
  }
  return after.filter((name, index) => places.has(name) && !stay.has(index));
}

/** Keep unfamiliar Cube keys: they may affect the result, even if Dipper doesn't read them. */
function calculation({
  title: _title,
  description: _description,
  format: _format,
  meta: _meta,
  public: _public,
  ...rest
}: Fields): Fields {
  return rest;
}

function diffOf([list, noun]: (typeof LISTS)[number], before: ModelCube, after: ModelCube): Diff {
  const was = new Map((before[list] ?? []).map((each) => [each.name, each]));
  const now = after[list] ?? [];
  const names = now.map(({ name }) => name);
  const present = new Set(names);
  const prior = [...was.keys()];
  const diff: Diff = {
    list,
    noun,
    added: names.filter((name) => !was.has(name)),
    removed: prior.filter((name) => !present.has(name)),
    retitled: [],
    changed: [],
    recalculated: [],
    moved: movedIn(prior, names),
  };
  for (const member of now) {
    const old = was.get(member.name);
    if (old === undefined || isDeepStrictEqual(old, member)) {
      continue;
    }
    const { name, title, ...body } = member;
    const { name: _name, title: previous, ...priorBody } = old;
    if (previous !== title) {
      diff.retitled.push(name);
    }
    if (!isDeepStrictEqual(priorBody, body)) {
      diff.changed.push(name);
    }
    if (!isDeepStrictEqual(calculation(old), calculation(member))) {
      diff.recalculated.push(name);
    }
  }
  return diff;
}

/** A reorder alone matters to the preview, but doesn't change what the cube reads. */
export function keyChanged(
  before: ModelCube,
  after: ModelCube,
  order: "as written" | "by name",
): boolean {
  const key = (cube: ModelCube) => {
    const parts = (cube.dimensions ?? [])
      .filter((dimension) => dimension.primary_key === true)
      .map(({ name, sql, type }) => ({ name, sql, type }));
    return order === "as written" ? parts : parts.sort((a, b) => a.name.localeCompare(b.name));
  };
  return !isDeepStrictEqual(key(before), key(after));
}

/** Compare the whole cube including properties that aren't in the model schema. */
function changedKeys(before: Fields, after: Fields): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !LISTS.some(([list]) => list === key) && !isDeepStrictEqual(before[key], after[key]),
  );
}

/** An added cube has no before, a removed one no after. */
export interface CubePair {
  readonly name: string;
  readonly before: ModelCube | undefined;
  readonly after: ModelCube | undefined;
  readonly diffs: readonly Diff[];
  readonly keys: readonly string[];
}

/** One comparison for the summary, the warnings and the numbers a preview runs. */
export function compareCubes(
  before: ModelCube | undefined,
  after: ModelCube | undefined,
): CubePair {
  const name = (before ?? after)?.name ?? "";
  const was = before ?? { name };
  const now = after ?? { name };
  return {
    name,
    before,
    after,
    diffs: LISTS.map((list) => diffOf(list, was, now)),
    keys: changedKeys(was, now),
  };
}

/** What the draft changes in words, one sentence for each kind of change. */
export function changesOf({ diffs, keys: own }: CubePair): string[] {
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
