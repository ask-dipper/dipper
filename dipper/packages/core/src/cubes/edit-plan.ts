// Reads a cube's draft, the file as it would be, against the file as published
// (concept/metrics.md#changing-the-model): what it changes, what uses that, and what to warn the
// person about, for every cube in the file. It refuses only a member that would disappear while
// something names it, a view Dipper manages that would break, and a pre-aggregation. Whether the
// file is valid is Cube's to say (edit-check.ts). Nothing is written here.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { loadMeta } from "../cube/client.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import { definitionsOf } from "../cube/definitions.ts";
import { modelGroups } from "../cube/request.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import type { FilePlan } from "../model/file-edit.ts";
import { phraseOf } from "../model/match-names.ts";
import { dateOf } from "../metrics/preview.ts";
import { modelUses, type ModelUses } from "../model-uses.ts";
import { readModel, type Located, type ModelCube, type ModelMember } from "../model/model.ts";
import { EVERYONE, isPersonal, sees } from "../model/policy.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import { mustStillBe, staleFile } from "../drafts/text-edit.ts";
import { martsOrNone } from "./calendar-join.ts";
import { refusePreAggregations } from "./pre-aggregations.ts";
import {
  changesOf,
  diffOf,
  Fields,
  LISTS,
  listOf,
  memberIn,
  nameOf,
  refuseInUse,
  sideOf,
  type Diff,
  type FileSide,
  type Side,
} from "./edit-diff.ts";
import type { CubeEditDraft } from "./edit-draft.ts";
import { movesOf, type CubePair, type Moves } from "./edit-moves.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import type { Mart } from "../marts/dbt.ts";
import { readExpression } from "../metrics/expression.ts";
import { recordedFacts, sameColumn } from "../model/column-facts.ts";
import { columnsOf, readFacts } from "../model/reads.ts";

/** The cube's keys that say what it reads and joins. */
const READS = ["sql", "sql_table", "extends", "data_source", "joins"];

/** The draft worked out and not yet published. */
export interface CubeEditPlan extends FilePlan {
  /** What Cube runs: each member the draft adds or changes, in any cube of the file, that a query may name. */
  readonly checks: { readonly what: string; readonly query: CubeQuery }[];
  /** Follow dependencies only for a preview, never on save, summary, or publish. */
  readonly previewMoves: () => Moves;
}

/**
 * A cube's members, with those it takes from the cubes it extends, each as its list and its short
 * name: a metric and a dimension by one name are two members, since a query names each its own way.
 */
function keysOf(model: readonly Located[], cube: ModelCube): string[] {
  const found = new Map<string, string>();
  const seen = new Set<string>();
  let each: ModelCube | undefined = cube;
  while (each !== undefined && !seen.has(each.name)) {
    seen.add(each.name);
    for (const [list] of LISTS) {
      for (const { name } of each[list] ?? []) {
        // A cube's own member stands in front of one by the same name in the cube it extends.
        found.set(name, found.get(name) ?? `${list} ${name}`);
      }
    }
    const parent: string | undefined = each.extends;
    each = model.find(({ cube: other }) => other.name === parent)?.cube;
  }
  return [...found.values()];
}

/**
 * Throws when a member some cube has now, its own or one it extends, is gone from the model as
 * drafted while something names it: of Dipper's, or the SQL of a member or a join left in the model.
 */
async function refuseUsed(
  readers: ModelUses,
  model: readonly Located[],
  next: readonly Located[],
): Promise<void> {
  const gone = model.flatMap(({ cube }) => {
    const kept = next.find((each) => each.cube.name === cube.name);
    const left = new Set(kept === undefined ? [] : keysOf(next, kept.cube));
    return keysOf(model, cube)
      .filter((key) => !left.has(key))
      .map((key) => `${cube.name}.${key.slice(key.indexOf(" ") + 1)}`);
  });
  const used = await Promise.all(
    // Cube reads a join's SQL only when a query crosses it, so the model as drafted is searched too.
    gone.map(async (name) => ({
      name,
      uses: await readers.member(name, { afterRemoval: next }),
    })),
  );
  refuseInUse(
    used,
    "Change what uses it first, or rename it with model.rename, which changes every use.",
  );
}

/** The dimensions that make the cube's key, in an order of their own. */
const keyOf = (raw: Fields): unknown =>
  listOf(raw["dimensions"])
    .filter((dimension) => dimension["primary_key"] === true)
    .map(({ name, sql, type }) => ({ name, sql, type }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

/** A warning when the draft leaves the cube without a date its metrics are counted by. */
function undated(before: Side, after: Side): string[] {
  if (dateOf(after.cube) !== undefined) {
    return [];
  }
  const name = after.cube.name;
  const date = Value.Check(Fields, after.raw["meta"]) ? after.raw["meta"]["date"] : undefined;
  if (typeof date !== "string") {
    return dateOf(before.cube) === undefined
      ? []
      : [`${name} no longer says which date its metrics are counted by. Name one in meta.date.`];
  }
  const how =
    memberIn(after.cube, date) === undefined
      ? `which the draft ${memberIn(before.cube, date) === undefined ? "doesn't hold" : "removes"}`
      : "which isn't a time dimension in the draft";
  return [`${name} counts its metrics by ${date}, ${how}. Name another date in meta.date.`];
}

/** Whether a query may name the member: Cube hides a key unless the key says it is public. */
const shown = (member: ModelMember): boolean => member.public ?? member.primary_key !== true;

/** Explicitly public members that disappear, including those whose member kind changes. */
function removedPublicMembers(before: ModelCube, after?: ModelCube): string[] {
  return LISTS.flatMap(([list]) =>
    (before[list] ?? [])
      .filter(
        (member) =>
          member.public === true &&
          after?.[list]?.some(({ name }) => name === member.name) !== true,
      )
      .map(({ name }) => `${name}, which said it is public, is removed`),
  );
}

function shownChanges(before: ModelCube, after: ModelCube): string[] {
  const changed = LISTS.flatMap(([list]) =>
    (after[list] ?? []).flatMap((member) =>
      shownChange(
        before[list]?.find(({ name }) => name === member.name),
        member,
      ),
    ),
  );
  return [...removedPublicMembers(before, after), ...changed];
}

function shownChange(old: ModelMember | undefined, member: ModelMember): string[] {
  if (old === undefined) {
    return member.public === true ? [`${member.name} is added as public`] : [];
  }
  if (shown(old) !== shown(member)) {
    return [`${member.name} becomes ${shown(member) ? "visible" : "hidden"}`];
  }
  // The flag changed and a query may name the member as before, which the person still hears.
  return old.public === member.public ? [] : [`whether ${member.name} says it is public`];
}

function visibilityWarning(cube: string, changes: readonly string[]): string[] {
  return changes.length === 0 ? [] : [`Changes who can see ${cube}: ${changes.join(", ")}.`];
}

/** What the draft changes in one cube that the person should weigh: who sees it, and what it reads. */
function shapeWarnings(before: Side, after: Side): string[] {
  const name = after.cube.name;
  const differs = (key: string): boolean => !isDeepStrictEqual(before.raw[key], after.raw[key]);
  const seen = [
    ...(differs("access_policy") ? ["its access policy"] : []),
    ...(differs("public") ? ["whether the cube is public"] : []),
    ...shownChanges(before.cube, after.cube),
  ];
  const reads = [
    ...READS.filter(differs),
    ...(isDeepStrictEqual(keyOf(before.raw), keyOf(after.raw)) ? [] : ["its key"]),
  ];
  return [
    ...undated(before, after),
    ...visibilityWarning(name, seen),
    ...(reads.length === 0 ? [] : [`Changes what ${name} reads or joins: ${reads.join(", ")}.`]),
  ];
}

const Unlisted = Type.Object({ unlisted: Type.Literal(true) });

/** A listed metric by its full name, with the title people see and the one its file gives it. */
interface Titled {
  readonly name: string;
  readonly title: string;
  readonly given: string | undefined;
}

/**
 * The listed metrics Cube has in the model as drafted that no cube file of it holds, such as a
 * view's. Cube is asked with the draft in place, since a view's metric takes its title from the
 * cube it shows, and the draft may add the view or retitle what it shows.
 */
async function listedElsewhere(
  context: Context,
  draft: CubeEditDraft,
  next: readonly ModelCube[],
): Promise<Titled[] | string> {
  const groups = await modelGroups(context.repoDir);
  const inFiles = new Set(next.map(({ name }) => name));
  try {
    const meta = await withSavedDraft(context, [draft], async (cube) =>
      loadMeta(cube, groups, context.signal),
    );
    return definitionsOf(meta)
      .filter(({ kind, name }) => kind === "measure" && !inFiles.has(name.split(".")[0] ?? ""))
      .map(({ name, title }) => ({ name, title, given: title }));
  } catch (error) {
    if (error instanceof CommandError) {
      // The draft is still checked against the cube files, and the person hears what wasn't read.
      return `Cube couldn't list the metrics of the model as drafted, so Dipper didn't look for the draft's titles among the metrics of views. ${error.message}`;
    }
    throw error;
  }
}

/** The listed metrics the model's cube files declare directly. */
function listedInFiles(next: readonly ModelCube[]): Titled[] {
  return next.flatMap((cube) =>
    (cube.public === false ? [] : (cube.measures ?? []))
      .filter(({ public: open, meta }) => open !== false && !Value.Check(Unlisted, meta))
      // Cube titles a metric with none by its name.
      .map(({ name, title }) => ({
        name: `${cube.name}.${name}`,
        title: title ?? name.replaceAll("_", " "),
        given: title,
      })),
  );
}

function sharedTitle({ name, title }: Titled, listed: readonly Titled[]): string[] {
  const same = listed.find(
    (other) => other.name !== name && phraseOf(other.title) === phraseOf(title),
  );
  return same === undefined
    ? []
    : [`${name} has the title "${title}", which ${same.name} has too.`];
}

/** Each metric's title the draft adds or changes that another listed metric has. */
function titleWarnings(listed: readonly Titled[], before: ModelCube, after: ModelCube): string[] {
  return listed
    .filter(({ name }) => name.startsWith(`${after.name}.`))
    .flatMap((metric) => {
      const old = (before.measures ?? []).find(
        (each) => `${after.name}.${each.name}` === metric.name,
      );
      return old === undefined || old.title !== metric.given ? sharedTitle(metric, listed) : [];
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

/** The cube's own columns a member's SQL reads, or undefined where Dipper can't read the SQL. */
async function columnsRead(
  sqls: readonly string[],
  warehouse: Warehouse | undefined,
): Promise<string[] | undefined> {
  try {
    const read = await Promise.all(
      sqls.map(async (sql) => readExpression(sql, "sql", "metric", warehouse)),
    );
    return [...new Set(read.flatMap(({ columns }) => columns))];
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** A warning for a member whose SQL reads columns nobody has said are personal data or not. */
async function unreviewedWarning(
  context: Context,
  { cube, marts }: { readonly cube: ModelCube; readonly marts: readonly Mart[] },
  { name, sqls }: { readonly name: string; readonly sqls: readonly string[] },
): Promise<string[]> {
  const columns = await columnsRead(sqls, context.cube.warehouse);
  if (columns === undefined) {
    const known = columnsOf(cube, marts);
    return known === undefined || known.partial === true
      ? [
          `Dipper can't tell which columns ${cube.name}.${name} reads, so it didn't look for ones nobody has reviewed. Record each with cube.review.`,
        ]
      : [];
  }
  const missing = readFacts(cube, marts, columns).unreviewed;
  if (cube.extends !== undefined && missing.length > 0) {
    return [
      `${cube.name}.${name} reads ${missing.join(", ")}, and ${cube.name} extends ${cube.extends}, so Dipper can't tell whether anyone has reviewed it. Review it there with cube.review for ${cube.extends}.`,
    ];
  }
  return missing.length === 0
    ? []
    : [
        `${cube.name}.${name} reads ${missing.join(", ")}, which nobody has reviewed for personal data. Run cube.review to say whether ${missing.length === 1 ? "it is" : "each is"}.`,
      ];
}

/** What the draft changes of the facts recorded on the cube's columns, which cube.review counts. */
function factWarnings(before: Side, after: Side): string[] {
  const was = recordedFacts(before.cube);
  const now = recordedFacts(after.cube);
  const marked = (facts: typeof now, name: string): boolean =>
    facts.some((fact) => fact.pii && sameColumn(fact.name, name));
  const lifted = was.filter(({ name, pii }) => pii && !marked(now, name)).map(({ name }) => name);
  const moved =
    was.length > 0 &&
    ["sql", "sql_table"].some((key) => !isDeepStrictEqual(before.raw[key], after.raw[key]));
  const name = after.cube.name;
  return [
    ...(lifted.length === 0
      ? []
      : [
          `Takes the personal data mark off ${lifted.join(", ")} of ${name}, so new metrics, segments, and dimensions may show ${lifted.length === 1 ? "it" : "them"}.`,
        ]),
    ...(moved
      ? [
          `Changes what ${name} reads, and its columns were reviewed as they were. Run cube.review again for any that now hold something else.`,
        ]
      : []),
  ];
}

/** Each member the draft adds or changes whose SQL reads a personal column, or an unreviewed one. */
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
  const marts = await martsOrNone(context.repoDir);
  const personal = (columnsOf(cube, marts)?.columns ?? [])
    .filter(({ pii }) => pii === true)
    .map(({ name }) => name);
  const warnings = await Promise.all(
    touched.map(async ({ list, name }) => {
      const sqls = sqlIn(listOf(raw[list]).find((each) => nameOf(each) === name));
      if (list === "dimensions" && isPersonal(memberIn(cube, name)?.meta)) {
        return [];
      }
      const words = sqls
        .join(" ")
        .toLowerCase()
        .split(/[^a-z0-9_]+/);
      const column = personal.find((each) => words.includes(each.toLowerCase()));
      return column === undefined
        ? unreviewedWarning(context, { cube, marts }, { name, sqls })
        : [
            `${cube.name}.${name} reads the column ${column}, which is marked as personal data${list === "dimensions" ? ", without meta.pii: true" : ""}.`,
          ];
    }),
  );
  return warnings.flat();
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
    shown(member) &&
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
  readers: ModelUses,
  cube: string,
  diffs: readonly Diff[],
): Promise<string[]> {
  const kept = diffs.flatMap(({ retitled, changed, moved }) => [...retitled, ...changed, ...moved]);
  const found = await Promise.all(
    [...new Set(kept)].map(async (name) => {
      const uses = await readers.member(`${cube}.${name}`);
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
  const reader = { name, readCommand: "cube.get" };
  await mustStillBe(context.repoDir, { file, base }, reader);
  const model = await readModel(context.repoDir);
  const live = model.find((each) => each.cube.name === name && each.file === file);
  if (live === undefined) {
    throw staleFile(file, reader);
  }
  return { model, live };
}

/** The title warnings of one cube. Cube is asked for the metrics of views only when the draft gives a metric a title. */
async function titlesOf(
  models: Models,
  diffs: readonly Diff[],
  before: ModelCube,
  after: ModelCube,
): Promise<string[]> {
  if (
    !diffs.some(
      ({ list, added, retitled }) => list === "measures" && added.length + retitled.length > 0,
    )
  ) {
    return [];
  }
  const elsewhere = await models.elsewhere();
  const inFiles = listedInFiles(models.next);
  return typeof elsewhere === "string"
    ? [...titleWarnings(inFiles, before, after), elsewhere]
    : titleWarnings([...inFiles, ...elsewhere], before, after);
}

/** A new view creates listed metric names even when its source measures didn't change. */
async function titlesOfNewViews(models: Models, added: ReadonlySet<string>): Promise<string[]> {
  if (added.size === 0) {
    return [];
  }
  const elsewhere = await models.elsewhere();
  if (typeof elsewhere === "string") {
    return [elsewhere];
  }
  const listed = [...listedInFiles(models.next), ...elsewhere];
  return elsewhere
    .filter(({ name }) => added.has(name.split(".")[0] ?? ""))
    .flatMap((metric) => sharedTitle(metric, listed));
}

interface Models {
  readonly now: readonly Located[];
  readonly readers: ModelUses;
  readonly next: readonly ModelCube[];
  readonly elsewhere: () => Promise<Titled[] | string>;
}

type Part = Pick<CubeEditPlan, "changes" | "uses" | "warnings" | "checks"> & {
  readonly pair: CubePair;
};

/** What the draft does to one cube of the file. A cube beside the drafted one is named in each change. */
async function partOf(
  context: Context,
  models: Models,
  { before, after }: { readonly before: Side | undefined; readonly after: Side },
  beside: boolean,
): Promise<Part> {
  const name = after.cube.name;
  const was = before ?? { cube: { name }, raw: { name } };
  const diffs = LISTS.map((list) => diffOf(list, was, after));
  const changes = before === undefined ? [`Adds the cube ${name}.`] : changesOf(diffs, was, after);
  return {
    pair: { before, after, diffs },
    changes:
      beside && before !== undefined ? changes.map((each) => `In ${name}: ${each}`) : changes,
    uses: await usesOfChanged(models.readers, name, diffs),
    warnings: [
      ...shapeWarnings(was, after),
      ...(await titlesOf(models, diffs, was.cube, after.cube)),
      ...(await personalWarnings(context, after, diffs)),
      ...factWarnings(was, after),
    ],
    checks: checksOf(after.cube, diffs),
  };
}

/** Include removed cubes and note any view edits in the same file. */
function previewMoves(
  models: Models,
  parts: readonly Part[],
  published: FileSide,
  drafted: FileSide,
  removed: readonly ModelCube[],
): Moves {
  const pairs = parts.map(({ pair }) => pair);
  const empty = { cube: { name: "" }, raw: {} };
  for (const cube of removed) {
    const before = published.pick(cube.name);
    if (before !== undefined) {
      pairs.push({
        before,
        after: undefined,
        diffs: LISTS.map((list) => diffOf(list, before, empty)),
      });
    }
  }
  const preview = movesOf(pairs, models);
  const views = ({ rest }: FileSide) => (Value.Check(Fields, rest) ? listOf(rest["views"]) : []);
  if (!isDeepStrictEqual(views(published), views(drafted))) {
    preview.without.push("The file also changes Cube views. A view preview shows no data values.");
  }
  return preview;
}

/** Cubes beside the one being edited that the draft also adds or changes. */
function alsoChanged(published: FileSide, drafted: FileSide, name: string) {
  return [...new Set(drafted.cubes.map((cube) => cube.name))]
    .filter((each) => each !== name)
    .flatMap((each) => {
      const before = published.pick(each);
      const after = drafted.pick(each);
      return after === undefined || isDeepStrictEqual(before?.raw, after.raw)
        ? []
        : [{ before, after }];
    });
}

/** The draft's change, read against the model as it is now. Throws when it can't be published. */
export async function planCubeEdit(context: Context, draft: CubeEditDraft): Promise<CubeEditPlan> {
  const { cube: name, file, text } = draft;
  const { model, live } = await liveOf(context, draft);
  if (text === live.text) {
    throw new CommandError("invalid_input", `The draft of ${name} changes nothing in ${file}.`);
  }
  const published = sideOf(file, live.text, name);
  const before = published.drafted();
  const drafted = sideOf(file, text, name);
  refusePreAggregations(drafted.cubes);
  const next = [
    ...model.filter((each) => each.file !== file),
    ...drafted.cubes.map((cube) => ({ file, text, cube })),
  ];
  const readers = modelUses(context, model);
  await refuseUsed(readers, model, next);
  // A preview refuses what a publish would, so a view Dipper manages is checked here too.
  await refuseBrokenViews(context.repoDir, new Map([[file, text]]));
  const after = drafted.drafted();
  const beside = alsoChanged(published, drafted, name);
  const cubes = next.map(({ cube }) => cube);
  let asked: Promise<Titled[] | string> | undefined;
  const models = {
    now: model,
    readers,
    next: cubes,
    elsewhere: async () => (asked ??= listedElsewhere(context, draft, cubes)),
  };
  const parts = await Promise.all([
    partOf(context, models, { before, after }, false),
    ...beside.map(async (pair) => partOf(context, models, pair, true)),
  ]);
  const removed = published.cubes.filter((cube) => drafted.pick(cube.name) === undefined);
  const addedViews = new Set(drafted.views.filter((view) => !published.views.includes(view)));
  return {
    name,
    file,
    before: live.text,
    text,
    checkedInputs: draft.base,
    changes: [
      ...parts.flatMap((part) => part.changes),
      ...removed.map((cube) => `Removes the cube ${cube.name}.`),
    ],
    uses: parts.flatMap((part) => part.uses),
    warnings: [
      ...parts.flatMap((part) => part.warnings),
      ...(await titlesOfNewViews(models, addedViews)),
      ...removed.flatMap((cube) => visibilityWarning(cube.name, removedPublicMembers(cube))),
      ...(isDeepStrictEqual(published.rest, drafted.rest)
        ? []
        : [`Changes ${file} outside the cube ${name}.`]),
    ],
    checks: parts.flatMap((part) => part.checks),
    previewMoves: () => previewMoves(models, parts, published, drafted, removed),
  };
}
