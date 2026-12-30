// Everything outside a cube that reads or stores a Cube model reference
// (concept/metrics.md#changing-or-removing-one, #renaming-one, #joining-cubes): the apps, hubs,
// skills, functions, shared components, and settings in the client repo, other cubes' SQL, app drafts, people's routines,
// routines, personal skills, and Home choices. One module owns both finding references and rewriting
// external stores so every reference-bearing surface stays in sync. What the person can't open is
// counted, never named (model-use-names.ts).
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { CubeDataset, CubeQuery, datasetMembers } from "@dipper/contracts";
import { membersOf as queryMembers } from "./cube/client.ts";
import { numbers } from "./home/references.ts";
import { homeUses, type HomeUses } from "./home/desk-store.ts";
import { componentFile, publishedComponents } from "./apps/components/shared.ts";
import { componentDrafts } from "./apps/components/stored.ts";
import { rewriteAppDrafts } from "./apps/drafts/draft.ts";
import { draftContent } from "./apps/drafts/replay.ts";
import type { DraftBody } from "./apps/drafts/schema.ts";
import type { Context } from "./command.ts";
import { CommandError, ifMissing } from "./errors.ts";
import { isRecord } from "./json.ts";
import { allMembersOf, cubesByName, membersOf, sqlOf, type Located } from "./model/model.ts";
import {
  cubePrefixPattern,
  datasetNamesInYaml,
  cubeRefs,
  granularitiesOf,
  memberRefs,
  sqlUses,
  textUses,
  usesMemberInModelSql,
  type MemberTarget,
  type Refs,
  type SqlContext,
} from "./model/refs.ts";
import { repoText, type RepoFile } from "./repo/files.ts";
import { hashOf } from "./drafts/text-edit.ts";
import { functionFile, workspaceFunctions } from "./functions/shared.ts";
import { changeText, textMatches } from "./functions/source.ts";
import { functionDrafts } from "./functions/stored.ts";
import {
  appDraftUse,
  folderUse,
  routineUse,
  personalSkillUse,
  useWords,
  type Use,
} from "./model-use-names.ts";
import { RoutineCheck } from "./routines/checks/schema.ts";
import { hasRunOnce, Routine, TaskCall, type StoredRoutine } from "./routines/schema.ts";
import type { RoutineText } from "./routines/store.ts";
import { personalSkills, renamePersonal } from "./skills/personal.ts";
import { OLD_TERMS_FILE, TERMS_DIR } from "./terms/file.ts";

/** The folders of the client repo whose files can name a Cube model member, with what each holds. */
const FOLDERS = [
  ["apps", "app"],
  ["hubs", "hub"],
  ["skills", "skill"],
] as const;

/** The files at the client repo's top that can name one. */
const FILES = ["dipper.config.yaml", OLD_TERMS_FILE];

/** Member lists in Cube queries and app datasets. */
const QUERY_ARRAYS = ["measures", "dimensions", "segments", "timeDimensions"];

/** One file of the client repo a rename rewrote. */
export interface Rewritten {
  readonly file: string;
  readonly before: string;
  readonly text: string;
}

/** A rename as the stores need it: how a text changes, the metrics renamed, and the files rewritten. */
interface StoreRename {
  /** A text that names what is renamed, with the new name in its place. */
  readonly swap: (text: string) => string;
  /** A DuckDB SQL string (a check's or derived dataset sql) with flat column names renamed. */
  readonly swapSql: (sql: string, context?: SqlContext) => string;
  /** Each metric's full name before and after, for people's Home. */
  readonly metrics: readonly (readonly [from: string, to: string])[];
  readonly files: readonly Rewritten[];
}

interface StringChangers {
  readonly text: (value: string) => string;
  readonly sql: (value: string) => string;
}

/** The rename plan compares two listings. Recursive readdir can return them in different orders. */
async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(
    ifMissing<Dirent[]>([]),
  );
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

const isPython = (file: string): boolean => file.endsWith(".py");

/** Whether the file's text matches. Python is looked at only in its strings and comments. */
const fileMatches = (file: string, text: string, matches: (text: string) => boolean): boolean =>
  isPython(file) ? textMatches(text, matches) : matches(text);

/** The file's text changed. Python changes only in its strings and comments. */
export const changeFile = (file: string, text: string, change: (text: string) => string): string =>
  isPython(file) ? changeText(text, change) : change(text);

/** Read the workspace once, even when an edit changes many members. */
async function referenceFiles(repoDir: string): Promise<RepoFile[]> {
  const inFolders = await Promise.all(
    [...FOLDERS.map(([folder]) => folder), TERMS_DIR].map(async (folder) =>
      (await filesUnder(join(repoDir, folder))).map((file) => `${folder}/${file}`),
    ),
  );
  const read = await Promise.all(
    [...inFolders.flat(), ...FILES].map(async (file) => ({
      file,
      text: (await repoText(repoDir, file)) ?? "",
    })),
  );
  const functions = (await workspaceFunctions(repoDir)).map(({ name, source }) => ({
    file: functionFile(name),
    text: source,
  }));
  const components = (await publishedComponents(repoDir)).flatMap(({ name, files }) =>
    Object.entries(files).map(([path, text]) => ({ file: componentFile(name, path), text })),
  );
  return [...read, ...functions, ...components];
}

/** Every file of the apps, hubs, skills, terms, functions, and components, and the top-level files, that matches. */
export async function filesNaming(
  repoDir: string,
  matches: (text: string) => boolean,
): Promise<RepoFile[]> {
  return (await referenceFiles(repoDir)).filter(({ file, text }) =>
    fileMatches(file, text, matches),
  );
}

/** The app, hub, or skill a file belongs to, or undefined for shared code, a term, or a top-level file. */
function placeOf(file: string) {
  // An app or a skill is a folder, and a hub is one file: either way its id comes first.
  const [folder, id = ""] = file.split("/");
  const noun = FOLDERS.find(([name]) => name === folder)?.[1];
  return noun === undefined ? undefined : { noun, id: id.replace(/\.ya?ml$/, "") };
}

/** Code or a term everyone here shares, by its name, or a top-level file by its own. */
const wordsOf = (file: string): string =>
  file
    .replace(/^terms\/(.*)\.md$/, "the term $1")
    .replace(/^functions\/(.*)\.py$/, "the function workspace.$1")
    .replace(/^components\/([^/]+)\/.*$/, "the component workspace.$1");

/** Resolve each app, hub, skill or shared code name once per plan, however many files match. */
function fileNames(context: Context) {
  const known = new Map<string, Promise<Use>>();
  const nameFile = async (file: string) => {
    const place = placeOf(file);
    const key = place === undefined ? wordsOf(file) : `${place.noun}:${place.id}`;
    let use = known.get(key);
    if (use === undefined) {
      use =
        place === undefined
          ? Promise.resolve({ words: key })
          : folderUse(context, place.noun, place.id);
      known.set(key, use);
    }
    return { file, key, use: await use };
  };
  return async (files: readonly string[]) => {
    const named = await Promise.all(files.map(nameFile));
    const places = new Map(named.map(({ key, use }) => [key, use]));
    return {
      files: named.flatMap(({ file, use }) => ("words" in use ? [file] : [])),
      uses: [...places.values()],
    };
  };
}

/** The files the person may read the names of, and what the others belong to, as counts. */
export async function namedFiles(
  context: Context,
  files: readonly string[],
): Promise<{ files: string[]; hidden: Use[] }> {
  const named = await fileNames(context)(files);
  return { files: named.files, hidden: named.uses.filter((use) => "hidden" in use) };
}

/** Dataset table names and upstream query text for disambiguating derived SQL in an app draft. */
function draftSqlContext(draft: DraftBody): SqlContext {
  const skip = new Set(datasetNamesInYaml(draft.base.text));
  const sources = [draft.base.text];
  for (const entry of draft.entries) {
    if (entry.kind === "restore") {
      sources.push(entry.text);
      for (const name of datasetNamesInYaml(entry.text)) {
        skip.add(name);
      }
      continue;
    }
    const { op } = entry;
    if (op.op === "dataset.add" || op.op === "dataset.update") {
      skip.add(op.name.toLowerCase());
    }
    sources.push(JSON.stringify(op));
  }
  return { skip, source: sources.join("\n") };
}

/**
 * Whether any string or key in a stored value names it. What `key` holds says how to read it:
 * derived/check `sql` as DuckDB SQL, and a file by its name, as `fileMatches` does.
 */
function valueMatches(value: unknown, refs: Refs, sqlContext?: SqlContext, key = ""): boolean {
  if (typeof value === "string") {
    return key === "sql"
      ? sqlUses(value, refs, sqlContext)
      : fileMatches(key, value, (text) => textUses(text, refs));
  }
  if (Array.isArray(value)) {
    return value.some((each) => valueMatches(each, refs, sqlContext));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(
    ([name, each]) => textUses(name, refs) || valueMatches(each, refs, sqlContext, name),
  );
}

/** The value with every string in it, keys included, changed, each read as `valueMatches` does. */
function mapStrings(value: unknown, changers: StringChangers, key = ""): unknown {
  if (typeof value === "string") {
    return key === "sql" ? changers.sql(value) : changeFile(key, value, changers.text);
  }
  if (Array.isArray(value)) {
    return value.map((each: unknown) => mapStrings(each, changers));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [
        changers.text(name),
        mapStrings(each, changers, name),
      ]),
    );
  }
  return value;
}

/** Which Home layouts use it, without naming the people. */
function homesUses({ team, people }: HomeUses): Use[] {
  const layouts = team ? ["the starting Home layout"] : [];
  if (people > 0) {
    layouts.push(people === 1 ? "one person's Home" : `the Home of ${String(people)} people`);
  }
  return layouts.map((words) => ({ words }));
}

/** What can hold a reference to a member or a query across a join. */
async function storedQueries(context: Context) {
  const [apps = [], routines] = await Promise.all([context.drafts?.list(), liveRoutines(context)]);
  return {
    routines,
    draftsHolding: async (inDraft: (draft: DraftBody) => boolean): Promise<Use[]> =>
      Promise.all(apps.filter(inDraft).map(async ({ app }) => appDraftUse(context, app))),
  };
}

/** The part of a routine a person writes, which can name a metric. */
const routineText = ({ prompt, skillInputs }: StoredRoutine): string[] => [
  prompt ?? "",
  ...Object.values(skillInputs),
];

/** What a derived query in a routine's task reads its columns from. */
const taskSql = (task: TaskCall): SqlContext => ({ source: JSON.stringify(task) });

/** What a check's SQL reads its columns from. */
const checkSqlContext = ({ query, data }: RoutineCheck): SqlContext => ({
  source: JSON.stringify(query ?? data),
});

/** Whether what a routine looks at or runs, beside its words, holds a reference. */
const inCalls = (
  { task, check }: StoredRoutine,
  holds: (value: unknown, sql: SqlContext) => boolean,
): boolean =>
  (task ? holds(task, taskSql(task)) : false) ||
  (check ? holds(check, checkSqlContext(check)) : false);

/** The routines that may run again: a one-off that has run won't, and a paused one can. */
const liveRoutines = async (context: Context): Promise<StoredRoutine[]> =>
  ((await context.routines?.list()) ?? []).filter((each) => !hasRunOnce(each));

/** All the external sources for one model plan. A publish under the lock reads them afresh. */
async function sourcesOf(context: Context) {
  const [files, stored, functions, components, layouts = []] = await Promise.all([
    referenceFiles(context.repoDir),
    storedQueries(context),
    functionDrafts.every(context),
    componentDrafts.every(context),
    context.homeDesks?.all(),
  ]);
  const skills = stored.routines.every(({ skill }) => skill === null)
    ? []
    : personalSkills.list(context);
  return { files, ...stored, skills, functions, components, layouts };
}

type Sources = Awaited<ReturnType<typeof sourcesOf>>;

/** The routines that name it, in their own words or in those of a personal skill they run. */
function routinesHolding(context: Context, { routines, skills }: Sources, refs: Refs): Use[] {
  const uses = (text: string): boolean => textUses(text, refs);
  const matching = new Set(
    skills.filter(({ instructions }) => uses(instructions)).map(({ name }) => name),
  );
  return routines
    .filter(
      (routine) =>
        routineText(routine).some(uses) ||
        matching.has(routine.skill ?? "") ||
        inCalls(routine, (value, sql) => valueMatches(value, refs, sql)),
    )
    .map((routine) => routineUse(context, routine));
}

const BRAND = { words: "the brand context" };

const codeDraftUse = (noun: "function" | "component", name: string): Use => ({
  words: `the draft of the ${noun} ${name}`,
});

/** What Dipper keeps outside the repo that names it: drafts, routines, and Home choices. */
async function inStores(context: Context, sources: Sources, refs: Refs): Promise<Use[]> {
  const held = await sources.draftsHolding((draft) =>
    valueMatches(draft, refs, draftSqlContext(draft)),
  );
  const functions = sources.functions
    .filter(({ definition }) => textMatches(definition.source, (text) => textUses(text, refs)))
    .map(({ name }) => codeDraftUse("function", name));
  const components = sources.components
    .filter(({ definition }) => valueMatches(definition.files, refs))
    .map(({ name }) => codeDraftUse("component", name));
  const brand = (await context.brandContext?.latest())?.text ?? "";
  const events = ((await context.events?.list()) ?? [])
    .filter(({ body }) => body !== null && valueMatches(body, refs))
    .map(({ slug }) => ({ words: `the event ${slug}` }));
  const using = sources.layouts.filter(({ data }) =>
    valueMatches(numbers(data.layout.items), refs),
  );
  return [
    ...held,
    ...routinesHolding(context, sources, refs),
    ...functions,
    ...components,
    ...events,
    ...(textUses(brand, refs) ? [BRAND] : []),
    ...homesUses(homeUses(using)),
  ];
}

/** The model's other members whose SQL names it by full name, `{short}`, or `CUBE.short`. */
function inModel(model: readonly Located[], target: MemberTarget): Use[] {
  const full = `${target.cube}.${target.member}`;
  return model.flatMap(({ cube }) =>
    membersOf(cube)
      .filter((member) => `${cube.name}.${member.name}` !== full)
      .filter((member) =>
        sqlOf(member).some((sql) => usesMemberInModelSql(sql, target, cube.name === target.cube)),
      )
      .map((member) => ({ words: `${cube.name}.${member.name}` })),
  );
}

/**
 * The joins in `searched` whose SQL names the member. Cube reads a join's SQL only when a query
 * crosses the join, so a model whose join names a member that is gone still compiles.
 */
function joinsNaming(target: MemberTarget, searched: readonly Located[]): string[] {
  return searched.flatMap(({ cube }) =>
    (cube.joins ?? [])
      .filter(({ sql = "" }) => usesMemberInModelSql(sql, target, cube.name === target.cube))
      .map(({ name: to }) => `the join from ${cube.name} to ${to}`),
  );
}

export interface ModelUses {
  /** For a removal, check SQL and joins in the model that would remain. */
  readonly member: (
    name: string,
    options?: { readonly afterRemoval: readonly Located[] },
  ) => Promise<string[]>;
  /** What names any member of a cube, including other cubes built from one. */
  readonly cube: (name: string) => Promise<string[]>;
}

/** Uses for one edit, read on the first lookup and shared across its members and cubes. */
export function modelUses(context: Context, model: readonly Located[]): ModelUses {
  const byName = cubesByName(model);
  const nameFiles = fileNames(context);
  let loading: Promise<Sources> | undefined;

  function memberTargetOf(name: string): MemberTarget {
    const [cube = "", member = ""] = name.split(".");
    const found = model.find((each) => each.cube.name === cube);
    const members =
      found === undefined ? [] : (allMembersOf(byName, found.cube) ?? membersOf(found.cube));
    const modelMember = members.find((each) => each.name === member);
    return { cube, member, granularities: granularitiesOf(modelMember) };
  }

  async function find(refs: Refs, built: Use[]): Promise<string[]> {
    const sources = await (loading ??= sourcesOf(context));
    const files = sources.files.filter(({ file, text }) =>
      fileMatches(file, text, (part) => textUses(part, refs)),
    );
    const { uses } = await nameFiles(files.map(({ file }) => file));
    return useWords([...uses, ...built, ...(await inStores(context, sources, refs))]);
  }

  return {
    member: async (name, options) => {
      const remaining = options?.afterRemoval;
      const target = memberTargetOf(name);
      const uses = await find(memberRefs(target), inModel(remaining ?? model, target));
      return remaining === undefined ? uses : [...uses, ...joinsNaming(target, remaining)];
    },
    cube: async (cubeName) => {
      const found = model.find(({ cube }) => cube.name === cubeName);
      const members = found === undefined ? undefined : allMembersOf(byName, found.cube);
      const refs = cubeRefs({ cube: cubeName, ...(members === undefined ? {} : { members }) });
      const built = model.flatMap(({ cube }) =>
        cube.name === cubeName
          ? []
          : membersOf(cube)
              .filter((member) => sqlOf(member).some((sql) => textUses(sql, refs)))
              .map((member) => ({ words: `${cube.name}.${member.name}` })),
      );
      return find(refs, built);
    },
  };
}

/** Filter values can look like member names. Search the whole query only for unfamiliar shapes. */
function queryReferences(value: Record<string, unknown>): string {
  if (Value.Check(CubeDataset, value)) {
    return datasetMembers(value).join(" ");
  }
  if (Value.Check(CubeQuery, value)) {
    return queryMembers(value).join(" ");
  }
  return JSON.stringify(value);
}

/** Whether the value holds one query that names both sides of a join. */
function holdsBoth(value: unknown, both: (names: string) => boolean): boolean {
  if (Array.isArray(value)) {
    return value.some((each) => holdsBoth(each, both));
  }
  if (!isRecord(value)) {
    return false;
  }
  // A dataset can itself be named "measures". Only a query has a list there.
  const time = value["timeDimension"];
  const isQuery =
    QUERY_ARRAYS.some((key) => Array.isArray(value[key])) ||
    (isRecord(time) && typeof time["dimension"] === "string");
  return (
    (isQuery && both(queryReferences(value))) ||
    Object.values(value).some((each: unknown) => holdsBoth(each, both))
  );
}

/** A file's YAML, or its text where it doesn't read as YAML, so it is searched whole. */
function readYamlOrText(text: string): unknown {
  try {
    const value: unknown = parse(text);
    return value;
  } catch (error) {
    if (error instanceof Error) {
      return { measures: [text] };
    }
    throw error;
  }
}

/** An edit can add one half of a query to the other, or remove a query entirely. */
function draftQueries(draft: DraftBody, weekStart: Context["weekStart"]): unknown {
  if (draft.workbook) {
    return draft.workbook;
  }
  if (draft.custom) {
    return readYamlOrText(draft.custom.appYaml);
  }
  return draftContent(draft, weekStart);
}

/** The cubes that reach the cube through joins, or that the cube reaches, itself among them. */
function reach(model: readonly Located[], from: string, way: "to" | "from"): string[] {
  const seen = new Set([from]);
  for (const name of seen) {
    for (const { cube } of model) {
      const joins = (cube.joins ?? []).map((entry) => entry.name);
      if (way === "from" && cube.name === name) {
        joins.forEach((joined) => seen.add(joined));
      }
      if (way === "to" && joins.includes(name)) {
        seen.add(cube.name);
      }
    }
  }
  return [...seen];
}

/** Everything that reads a member of a cube on each side at once, in words a person can act on. */
async function usesOfBoth(
  context: Context,
  model: readonly Located[],
  sides: { readonly left: readonly string[]; readonly right: readonly string[] },
): Promise<string[]> {
  const { left, right } = sides;
  const leftPattern = cubePrefixPattern(left);
  const rightPattern = cubePrefixPattern(right);
  const both = (text: string) => leftPattern.test(text) && rightPattern.test(text);
  const reaches = new RegExp(String.raw`\{(?:${right.join("|")})[.}]`);
  const files = await filesNaming(context.repoDir, (text) => rightPattern.test(text));
  const repoUses = files
    .filter(
      ({ file, text }) => /^(?:apps|hubs)\//.test(file) && holdsBoth(readYamlOrText(text), both),
    )
    .map(({ file }) => file);
  const built = model.flatMap(({ cube }) =>
    left.includes(cube.name)
      ? membersOf(cube)
          .filter((member) => sqlOf(member).some((sql) => reaches.test(sql)))
          .map((member) => ({ words: `${cube.name}.${member.name}` }))
      : [],
  );
  const inStore = (each: unknown): boolean => holdsBoth(each, both);
  const inDraft = (draft: DraftBody) => inStore(draftQueries(draft, context.weekStart));
  const { routines, draftsHolding } = await storedQueries(context);
  const calling = routines.filter((routine) => inCalls(routine, inStore));
  const named = await fileNames(context)(repoUses);
  return useWords([
    ...named.uses,
    ...built,
    ...(await draftsHolding(inDraft)),
    ...calling.map((routine) => routineUse(context, routine)),
  ]);
}

/** Refuses removing a join while any app, hub, draft, routine, or metric reads both sides together. */
export async function refuseUsedJoin(
  context: Context,
  model: readonly Located[],
  name: string,
  to: string,
): Promise<void> {
  const uses = await usesOfBoth(context, model, {
    left: reach(model, name, "to"),
    right: reach(model, to, "from"),
  });
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `The join from ${name} to ${to} is used by ${uses.join(", ")}, which read both sides of it together. A join can be removed only while nothing does, so nothing that reads it breaks. Take it out of those first.`,
    );
  }
}

/** What a rename does to anything kept: the name swapped, and file hashes moved to the new files. */
function changerOf(
  { swap, swapSql, files }: StoreRename,
  sqlContext?: SqlContext,
): (value: unknown) => unknown {
  const hashes = new Map(files.map(({ before, text }) => [hashOf(before), hashOf(text)]));
  // A draft notes the hash of the published file it began from, which the rename rewrote.
  const changers: StringChangers = {
    text: (text) => hashes.get(text) ?? swap(text),
    sql: (sql) => swapSql(sql, sqlContext),
  };
  return (value) => mapStrings(value, changers);
}

/** How often a routine its owner is editing at the same moment is read again. */
const ROUTINE_TRIES = 3;

/** The routine's words with the new name, or undefined when its task or check can't hold it. */
function renamedText(
  rename: StoreRename,
  { prompt, skillInputs, task = null, check = null }: StoredRoutine,
): RoutineText | undefined {
  const { swap } = rename;
  const swapped: unknown = task && changerOf(rename, taskSql(task))(task);
  const checked: unknown = check && changerOf(rename, checkSqlContext(check))(check);
  return Value.Check(Type.Union([TaskCall, Type.Null()]), swapped) &&
    Value.Check(Type.Union([RoutineCheck, Type.Null()]), checked)
    ? {
        task: swapped,
        check: checked,
        prompt: prompt === null ? null : swap(prompt),
        skillInputs: Object.fromEntries(
          Object.entries(skillInputs).map(([key, value]) => [key, swap(value)]),
        ),
      }
    : undefined;
}

/** Everything of the routine a name can be in, to compare. */
const wordsIn = (routine: StoredRoutine): string =>
  JSON.stringify([routineText(routine), routine.task ?? null, routine.check ?? null]);

/** Whether the routine now has the new name, or undefined when it never had the old one. */
async function renameRoutine(
  context: Context,
  rename: StoreRename,
  id: string,
): Promise<boolean | undefined> {
  for (let tried = 0; tried < ROUTINE_TRIES; tried += 1) {
    const routine = await context.routines?.get(id);
    if (routine === undefined) {
      return undefined;
    }
    const text = renamedText(rename, routine);
    if (text === undefined) {
      return false;
    }
    if (wordsIn({ ...routine, ...text }) === wordsIn(routine)) {
      return undefined;
    }
    if (!Value.Check(Routine, { ...routine, ...text })) {
      return false;
    }
    if ((await context.routines?.setText(id, text, routine)) === true) {
      return true;
    }
  }
  return false;
}

/** Rewrites every routine that holds the name, and says which one still has the old one. */
async function renameInRoutines(context: Context, rename: StoreRename): Promise<Use[]> {
  const done: Use[] = [];
  for (const routine of await liveRoutines(context)) {
    const renamed = await renameRoutine(context, rename, routine.id);
    if (renamed !== undefined) {
      const use = routineUse(context, routine);
      const words = "words" in use ? use.words : "one routine you can't open";
      done.push(renamed ? use : { words: `${words}, which still has the old name` });
    }
  }
  return done;
}

/** Whose Home held it, in words, or nothing when nobody's did. */
async function renameOnHomes(context: Context, { metrics }: StoreRename): Promise<Use[]> {
  if (context.homeDesks === undefined || metrics.length === 0) {
    return [];
  }
  return homesUses(await context.homeDesks.rename(new Map(metrics)));
}

/** Publishes the brand context again with the new name, as the person who renamed it. */
async function renameInBrand(context: Context, { swap }: StoreRename): Promise<Use[]> {
  const now = await context.brandContext?.latest();
  const text = swap(now?.text ?? "");
  if (now === undefined || text === now.text) {
    return [];
  }
  const by = context.person.email;
  const saved = await context.brandContext?.publish({ text, by, replaces: now.version });
  return [saved === true ? BRAND : { words: `${BRAND.words}, which still has the old name` }];
}

/**
 * Renames it in every draft of an app, a function, or a component, every routine, personal skill, Home and brand context that holds it, and returns what it changed, after the uses
 * given, in words a person can check. Personal skills go last: one unreadable record stops them,
 * and the rest is then done.
 */
export async function renameInStores(
  context: Context,
  rename: StoreRename,
  before: readonly Use[] = [],
): Promise<string[]> {
  const drafts = await rewriteAppDrafts(context, (draft) =>
    changerOf(rename, draftSqlContext(draft))(draft),
  );
  const functions = await functionDrafts.rewrite(context, (definition) => ({
    ...definition,
    source: changeText(definition.source, rename.swap),
  }));
  const components = await componentDrafts.rewrite(context, ({ name, files }) => ({
    name,
    files: Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, rename.swap(text)]),
    ),
  }));
  return useWords([
    ...before,
    ...(await Promise.all(drafts.map(async (id) => appDraftUse(context, id)))),
    ...functions.map((name) => codeDraftUse("function", name)),
    ...components.map((name) => codeDraftUse("component", name)),
    ...(await renameInRoutines(context, rename)),
    ...(await renameOnHomes(context, rename)),
    ...(await renameInBrand(context, rename)),
    ...renamePersonal(context, rename.swap).map((skill) => personalSkillUse(context, skill)),
  ]);
}
