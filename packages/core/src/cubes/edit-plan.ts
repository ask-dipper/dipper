// Reads a cube's draft, the file as it would be, against the file as published
// (concept/metrics.md#changing-the-model): what it changes, what uses that, and what to warn the
// person about. It refuses only a member that would disappear while something of Dipper's names
// it. Whether the file is valid is Cube's to say (edit-check.ts). Nothing is written here.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { phraseOf } from "../metrics/match-names.ts";
import { usesOf } from "../metrics/uses.ts";
import {
  membersOf,
  readModel,
  type Located,
  type ModelCube,
  type ModelMember,
} from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { repoText } from "../repo/files.ts";
import {
  changesOf,
  diffOf,
  Fields,
  LISTS,
  listOf,
  memberIn,
  nameOf,
  sideOf,
  type Diff,
  type Side,
} from "./edit-diff.ts";
import { hashOf, type CubeEditDraft } from "./edit-draft.ts";
import { columnsOf } from "./reads.ts";

/** The cube's keys that say what it reads and joins. */
const READS = ["sql", "sql_table", "extends", "data_source", "joins"];

/** The draft worked out and not yet published. */
export interface CubeEditPlan {
  readonly name: string;
  readonly file: string;
  readonly text: string;
  /** The published file the draft was checked against. */
  readonly checkedInputs: string;
  /** What the draft changes, one sentence for each kind of change. */
  readonly changes: string[];
  /** What uses each member the draft changes. */
  readonly uses: string[];
  /** What the person should know before publishing, which Dipper doesn't block. */
  readonly warnings: string[];
  /** What Cube runs: each member the draft adds or changes that a query may name. */
  readonly checks: { readonly what: string; readonly query: CubeQuery }[];
}

/** Throws when something of Dipper's names a member the draft's file no longer holds. */
async function refuseUsed(
  context: Context,
  model: readonly Located[],
  before: readonly ModelCube[],
  after: readonly ModelCube[],
): Promise<void> {
  const gone = before.flatMap((cube) => {
    const kept = after.find((each) => each.name === cube.name);
    return membersOf(cube)
      .filter(({ name }) => kept === undefined || memberIn(kept, name) === undefined)
      .map(({ name }) => `${cube.name}.${name}`);
  });
  const used = await Promise.all(
    // The model isn't searched: Cube compiles it, and refuses a file that breaks what reads it.
    gone.map(async (name) => ({ name, uses: await usesOf(context, model, name, []) })),
  );
  const said = used
    .filter(({ uses }) => uses.length > 0)
    .map(({ name, uses }) => `${name} can't be removed: it is used by ${uses.join(", ")}.`);
  if (said.length > 0) {
    throw new CommandError(
      "conflict",
      `${said.join(" ")} The draft stays as it was. Change what uses it first, or rename it with model.rename, which changes every use.`,
    );
  }
}

/** The dimensions that make the cube's key, in an order of their own. */
const keyOf = (raw: Fields): unknown =>
  listOf(raw["dimensions"])
    .filter((dimension) => dimension["primary_key"] === true)
    .map(({ name, sql, type }) => ({ name, sql, type }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

/** A warning when the date the cube's metrics are counted by isn't a dimension of the draft's. */
function undated(before: Side, after: Side): string[] {
  const date = Value.Check(Fields, after.raw["meta"]) ? after.raw["meta"]["date"] : undefined;
  if (typeof date !== "string" || memberIn(after.cube, date) !== undefined) {
    return [];
  }
  const how = memberIn(before.cube, date) === undefined ? "doesn't hold" : "removes";
  return [
    `${after.cube.name} counts its metrics by ${date}, which the draft ${how}. Name another date in meta.date.`,
  ];
}

/** What the draft changes that the person should weigh: who sees the cube, what it reads, the rest of the file. */
function shapeWarnings(file: string, before: Side, after: Side): string[] {
  const name = after.cube.name;
  const differs = (key: string): boolean => !isDeepStrictEqual(before.raw[key], after.raw[key]);
  const flags = membersOf(after.cube)
    .filter((member) => {
      const old = memberIn(before.cube, member.name);
      return old !== undefined && old.public !== member.public;
    })
    .map((member) => `whether ${member.name} is public`);
  const seen = [
    ...(differs("access_policy") ? ["its access policy"] : []),
    ...(differs("public") ? ["whether the cube is public"] : []),
    ...flags,
  ];
  const reads = [
    ...READS.filter(differs),
    ...(isDeepStrictEqual(keyOf(before.raw), keyOf(after.raw)) ? [] : ["its key"]),
  ];
  return [
    ...undated(before, after),
    ...(seen.length === 0 ? [] : [`Changes who can see ${name}: ${seen.join(", ")}.`]),
    ...(reads.length === 0 ? [] : [`Changes what ${name} reads or joins: ${reads.join(", ")}.`]),
    ...(isDeepStrictEqual(before.rest, after.rest)
      ? []
      : [`Changes ${file} outside the cube ${name}.`]),
  ];
}

const Unlisted = Type.Object({ unlisted: Type.Literal(true) });

/** Each metric's title the draft adds or changes that another listed metric has. */
function titleWarnings(next: readonly ModelCube[], before: ModelCube, after: ModelCube): string[] {
  const listed = next.flatMap((cube) =>
    (cube.public === false ? [] : (cube.measures ?? []))
      .filter(({ public: open, meta }) => open !== false && !Value.Check(Unlisted, meta))
      // Cube titles a metric with none by its name.
      .map(({ name, title }) => ({
        name: `${cube.name}.${name}`,
        title: title ?? name.replaceAll("_", " "),
        given: title,
      })),
  );
  return listed
    .filter(({ name }) => name.startsWith(`${after.name}.`))
    .flatMap(({ name, title, given }) => {
      const old = (before.measures ?? []).find((each) => `${after.name}.${each.name}` === name);
      const same = listed.find(
        (other) => other.name !== name && phraseOf(other.title) === phraseOf(title),
      );
      return same !== undefined && (old === undefined || old.title !== given)
        ? [`${name} has the title "${title}", which ${same.name} has too.`]
        : [];
    });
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

/** Each member the draft adds or changes whose SQL names a column dbt flags as personal, unflagged. */
async function personalWarnings(
  context: Context,
  { cube, raw }: Side,
  diffs: readonly Diff[],
): Promise<string[]> {
  const touched = diffs.flatMap(({ list, added, changed }) =>
    [...new Set([...added, ...changed])].map((name) => ({ list, name })),
  );
  if (touched.length === 0) {
    return [];
  }
  const mart = columnsOf(cube, await martsIn(context.repoDir));
  if (mart === undefined) {
    return [
      `Dipper can't tell which columns the ${cube.name} cube has, so it didn't look for personal data in what the draft adds or changes.`,
    ];
  }
  const personal = mart.columns.filter(({ pii }) => pii === true).map(({ name }) => name);
  return touched.flatMap(({ list, name }) => {
    const words = sqlIn(listOf(raw[list]).find((each) => nameOf(each) === name))
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9_]+/);
    const column = personal.find((each) => words.includes(each.toLowerCase()));
    const flagged = list === "dimensions" && isPersonal(memberIn(cube, name)?.meta);
    return column === undefined || flagged
      ? []
      : [
          `${cube.name}.${name} reads the column ${column}, which dbt flags as personal data${list === "dimensions" ? ", without meta.pii: true" : ""}.`,
        ];
  });
}

/** What Cube runs: each member the draft adds, changes, or retitles that some group can query. */
function checksOf(after: ModelCube, diffs: readonly Diff[]): CubeEditPlan["checks"] {
  const groups =
    after.access_policy === undefined
      ? [EVERYONE]
      : [...new Set(after.access_policy.flatMap(({ group }) => group ?? []))];
  const open = (member: ModelMember | undefined): boolean =>
    member !== undefined &&
    after.public !== false &&
    // Cube leaves a key out of what a query may name unless the key says it is public.
    (member.public ?? member.primary_key !== true) &&
    groups.some((group) => sees(after, group, member.name));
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

/** What of Dipper's uses each member the draft changes and keeps, so the person knows what will show it. */
async function usesOfChanged(
  context: Context,
  model: readonly Located[],
  cube: string,
  diffs: readonly Diff[],
): Promise<string[]> {
  const kept = diffs.flatMap(({ retitled, changed, moved }) => [...retitled, ...changed, ...moved]);
  const found = await Promise.all(
    [...new Set(kept)].map(async (name) => {
      const uses = await usesOf(context, model, `${cube}.${name}`);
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

/** The draft's change, read against the model as it is now. Throws when it can't be published. */
export async function planCubeEdit(context: Context, draft: CubeEditDraft): Promise<CubeEditPlan> {
  const { cube: name, file, text } = draft;
  const { model, live } = await liveOf(context, draft);
  if (text === live.text) {
    throw new CommandError("invalid_input", `The draft of ${name} changes nothing in ${file}.`);
  }
  const before = sideOf(file, live.text, name).drafted();
  const drafted = sideOf(file, text, name);
  await refuseUsed(context, model, before.cubes, drafted.cubes);
  const after = drafted.drafted();
  const diffs = LISTS.map((list) => diffOf(list, before, after));
  const next = [
    ...model.filter((each) => each.file !== file).map(({ cube }) => cube),
    ...after.cubes,
  ];
  return {
    name,
    file,
    text,
    checkedInputs: draft.base,
    changes: changesOf(diffs, before, after),
    uses: await usesOfChanged(context, model, name, diffs),
    warnings: [
      ...shapeWarnings(file, before, after),
      ...titleWarnings(next, before.cube, after.cube),
      ...(await personalWarnings(context, after, diffs)),
    ],
    checks: checksOf(after.cube, diffs),
  };
}
