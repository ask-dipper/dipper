// Everything outside a cube that reads or stores a Cube model reference
// (concept/metrics.md#changing-or-removing-one, #renaming-one, #joining-cubes): the apps, hubs,
// skills, functions, shared components, workflows, and settings in the client repo, other cubes' SQL,
// app drafts, people's alerts, routines, personal skills, and Home choices. One module owns both finding references and rewriting
// external stores so every reference-bearing surface stays in sync. What the person can't open is
// counted, never named (model-use-names.ts).
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { numbers } from "./home/references.ts";
import { homeUses, type HomeUses } from "./home/desk-store.ts";
import { Alert } from "./alerts/schema.ts";
import { componentFile, publishedComponents } from "./apps/components/shared.ts";
import { componentDrafts } from "./apps/components/stored.ts";
import { rewriteAppDrafts } from "./apps/drafts/draft.ts";
import type { DraftBody } from "./apps/drafts/schema.ts";
import type { Context } from "./command.ts";
import { CommandError, ifMissing } from "./errors.ts";
import { membersOf, sqlOf, type Located } from "./model/model.ts";
import {
  allMembersOf,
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
  ownedUse,
  personalSkillUse,
  useWords,
  type Use,
} from "./model-use-names.ts";
import { Routine, type StoredRoutine } from "./routines/schema.ts";
import { TaskCall } from "./tasks/call.ts";
import { personalSkills, renamePersonal } from "./skills/personal.ts";
import { workflowFile, workflowNames } from "./workflows/files.ts";
import { changeFlow, flowMatches } from "./workflows/refs.ts";
import { NamedWorkflow } from "./workflows/schema.ts";
import { workflowDrafts } from "./workflows/stored.ts";

/** The folders of the client repo whose files can name a Cube model member, with what each holds. */
const FOLDERS = [
  ["apps", "app"],
  ["hubs", "hub"],
  ["skills", "skill"],
] as const;

/** The files at the client repo's top that can name one. */
const FILES = ["dipper.config.yaml", "terms.yml", "events.yaml", "context.md", "orders.yaml"];

/** The keys a query holds its members under, for cross-join checks. */
const QUERY_KEYS = ["measures", "dimensions", "segments"];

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
  /** A DuckDB SQL string (alert.sql or derived dataset sql) with flat column names renamed. */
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

interface Language {
  readonly matches: (text: string, matches: (text: string) => boolean) => boolean;
  readonly change: (text: string, change: (text: string) => string) => string;
}

/** What a file is written in, when its text isn't read whole. */
function languageOf(file: string): Language {
  if (file.endsWith(".py")) {
    return { matches: textMatches, change: changeText };
  }
  return file.startsWith("workflows/")
    ? { matches: flowMatches, change: changeFlow }
    : { matches: (text, matches) => matches(text), change: (text, change) => change(text) };
}

/** Whether the file's text matches. Python is looked at only in its strings and comments. */
const fileMatches = (file: string, text: string, matches: (text: string) => boolean): boolean =>
  languageOf(file).matches(text, matches);

/** The file's text changed. Python changes only in its strings and comments. */
export const changeFile = (file: string, text: string, change: (text: string) => string): string =>
  languageOf(file).change(text, change);

/**
 * Every file of the apps, hubs, skills, functions, components, and workflows, and the top-level files,
 * that matches.
 */
export async function filesNaming(
  repoDir: string,
  matches: (text: string) => boolean,
): Promise<RepoFile[]> {
  const inFolders = await Promise.all(
    FOLDERS.map(async ([folder]) =>
      (await filesUnder(join(repoDir, folder))).map((file) => `${folder}/${file}`),
    ),
  );
  const read = await Promise.all(
    [...inFolders.flat(), ...(await workflowNames(repoDir)).map(workflowFile), ...FILES].map(
      async (file) => ({
        file,
        text: (await repoText(repoDir, file)) ?? "",
      }),
    ),
  );
  const functions = (await workspaceFunctions(repoDir)).map(({ name, source }) => ({
    file: functionFile(name),
    text: source,
  }));
  const components = (await publishedComponents(repoDir)).flatMap(({ name, files }) =>
    Object.entries(files).map(([path, text]) => ({ file: componentFile(name, path), text })),
  );
  return [...read, ...functions, ...components].filter(({ file, text }) =>
    fileMatches(file, text, matches),
  );
}

/** The app, hub, or skill a file belongs to, or undefined for shared code or a top-level file. */
function placeOf(file: string) {
  // An app or a skill is a folder, and a hub is one file: either way its id comes first.
  const [folder, id = ""] = file.split("/");
  const noun = FOLDERS.find(([name]) => name === folder)?.[1];
  return noun === undefined ? undefined : { noun, id: id.replace(/\.ya?ml$/, "") };
}

/** Code or a workflow everyone here shares, by its name, or a top-level file by its own. */
const wordsOf = (file: string): string =>
  file
    .replace(/^functions\/(.*)\.py$/, "the function workspace.$1")
    .replace(/^workflows\/(.*)\.yaml$/, "the workflow $1")
    .replace(/^components\/([^/]+)\/.*$/, "the component workspace.$1");

/**
 * What the files belong to, each once: "the app sales" for apps/sales/app.yaml, "the function
 * workspace.ltv" for functions/ltv.py, or a top-level file by its own name.
 */
async function placesOf(context: Context, files: readonly string[]): Promise<Use[]> {
  const places = new Map(
    files.map((file) => {
      const place = placeOf(file);
      return [place === undefined ? wordsOf(file) : `${place.noun}:${place.id}`, { file, place }];
    }),
  );
  return Promise.all(
    [...places.values()].map(async ({ file, place }) =>
      place === undefined ? { words: wordsOf(file) } : folderUse(context, place.noun, place.id),
    ),
  );
}

/** The files the person may read the names of, and what the others belong to, as counts. */
export async function namedFiles(
  context: Context,
  files: readonly string[],
): Promise<{ files: string[]; hidden: Use[] }> {
  const read = await Promise.all(
    files.map(async (file) => {
      const place = placeOf(file);
      const use = place && (await folderUse(context, place.noun, place.id));
      return { file, shown: use === undefined || "words" in use };
    }),
  );
  const kept = read.filter(({ shown }) => shown).map(({ file }) => file);
  const rest = read.filter(({ shown }) => !shown).map(({ file }) => file);
  return { files: kept, hidden: await placesOf(context, rest) };
}

/** What the client repo holds that names it, and the top-level files that do. */
async function inRepo(context: Context, refs: Refs): Promise<Use[]> {
  const files = await filesNaming(context.repoDir, (text) => textUses(text, refs));
  return placesOf(
    context,
    files.map(({ file }) => file),
  );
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
 * derived/alert `sql` as DuckDB SQL, and a file by its name, as `fileMatches` does.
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

/** The app drafts and the alerts that hold it. */
async function storesHolding(
  context: Context,
  inDraft: (draft: DraftBody) => boolean,
  inAlert: (alert: Alert) => boolean,
): Promise<Use[]> {
  const apps = (await context.drafts?.list()) ?? [];
  const alerts = (await context.alerts?.list()) ?? [];
  return [
    ...(await Promise.all(apps.filter(inDraft).map(async ({ app }) => appDraftUse(context, app)))),
    ...alerts.filter(inAlert).map((alert) => ownedUse(context, "alert", alert)),
  ];
}

/** The part of a routine a person writes, which can name a metric. */
const routineText = ({ prompt, skillInputs }: StoredRoutine): string[] => [
  prompt ?? "",
  ...Object.values(skillInputs),
];

/** What a derived query in a routine's task, or a workflow, reads its columns from. */
const taskSql = (task: TaskCall | NamedWorkflow): SqlContext => ({ source: JSON.stringify(task) });

/** The routines that may run again: a one-off that has run won't, and a paused one can. */
const liveRoutines = async (context: Context): Promise<StoredRoutine[]> =>
  ((await context.routines?.list()) ?? []).filter(({ state }) => state !== "completed");

/** The routines that name it, in their own words or in those of a personal skill they run. */
async function routinesHolding(context: Context, refs: Refs): Promise<Use[]> {
  const uses = (text: string): boolean => textUses(text, refs);
  const routines = await liveRoutines(context);
  const skills = new Set(
    routines.every(({ skill }) => skill === null)
      ? []
      : personalSkills
          .list(context)
          .filter(({ instructions }) => uses(instructions))
          .map(({ name }) => name),
  );
  return routines
    .filter(
      (routine) =>
        routineText(routine).some(uses) ||
        skills.has(routine.skill ?? "") ||
        (routine.task ? valueMatches(routine.task, refs, taskSql(routine.task)) : false),
    )
    .map((routine) => ownedUse(context, "routine", routine));
}

const sharedDraftUse = (noun: "function" | "component" | "workflow", name: string): Use => ({
  words: `the draft of the ${noun} ${name}`,
});

/** What Dipper keeps outside the repo that names it: drafts, alerts, routines, and Home choices. */
async function inStores(context: Context, refs: Refs): Promise<Use[]> {
  const held = await storesHolding(
    context,
    (draft) => valueMatches(draft, refs, draftSqlContext(draft)),
    (alert) => valueMatches(alert, refs, { source: JSON.stringify(alert.query) }),
  );
  const functions = (await functionDrafts.every(context))
    .filter(({ definition }) => textMatches(definition.source, (text) => textUses(text, refs)))
    .map(({ name }) => sharedDraftUse("function", name));
  const components = (await componentDrafts.every(context))
    .filter(({ definition }) => valueMatches(definition.files, refs))
    .map(({ name }) => sharedDraftUse("component", name));
  const workflows = (await workflowDrafts.every(context))
    .filter(
      ({ definition }) =>
        valueMatches(definition, refs, taskSql(definition)) ||
        flowMatches(JSON.stringify(definition), (text) => textUses(text, refs)),
    )
    .map(({ name }) => sharedDraftUse("workflow", name));
  const layouts = (await context.homeDesks?.all()) ?? [];
  const using = layouts.filter(({ data }) => valueMatches(numbers(data.layout.items), refs));
  return [
    ...held,
    ...(await routinesHolding(context, refs)),
    ...functions,
    ...components,
    ...workflows,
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
export function joinsNaming(
  model: readonly Located[],
  name: string,
  searched: readonly Located[],
): string[] {
  const target = memberTargetOf(model, name);
  return searched.flatMap(({ cube }) =>
    (cube.joins ?? [])
      .filter(({ sql = "" }) => usesMemberInModelSql(sql, target, cube.name === target.cube))
      .map(({ name: to }) => `the join from ${cube.name} to ${to}`),
  );
}

function memberTargetOf(model: readonly Located[], name: string): MemberTarget {
  const [cube = "", member = ""] = name.split(".");
  const found = model.find((each) => each.cube.name === cube);
  const members =
    found === undefined ? [] : (allMembersOf(model, found.cube) ?? membersOf(found.cube));
  const modelMember = members.find((each) => each.name === member);
  return { cube, member, granularities: granularitiesOf(modelMember) };
}

/**
 * Everything that uses the metric, dimension, or segment with this full name, such as
 * orders.big_orders, in words a person can act on. Empty when nothing does. `searched` is the
 * model to look for it in, when that isn't the one that says what it is.
 */
export async function usesOf(
  context: Context,
  model: readonly Located[],
  name: string,
  searched: readonly Located[] = model,
): Promise<string[]> {
  const target = memberTargetOf(model, name);
  const refs = memberRefs(target);
  return useWords([
    ...(await inRepo(context, refs)),
    ...inModel(searched, target),
    ...(await inStores(context, refs)),
  ]);
}

/**
 * Everything that uses any metric, dimension, or segment of the cube, in words a person can act
 * on: the files and stores that name one, and the other cubes' members built from one.
 */
export async function usesOfCube(
  context: Context,
  model: readonly Located[],
  cubeName: string,
): Promise<string[]> {
  const found = model.find(({ cube }) => cube.name === cubeName);
  const members = found === undefined ? undefined : allMembersOf(model, found.cube);
  const refs = cubeRefs({ cube: cubeName, ...(members === undefined ? {} : { members }) });
  const built = model.flatMap(({ cube }) =>
    cube.name === cubeName
      ? []
      : membersOf(cube)
          .filter((member) => sqlOf(member).some((sql) => textUses(sql, refs)))
          .map((member) => ({ words: `${cube.name}.${member.name}` })),
  );
  return useWords([...(await inRepo(context, refs)), ...built, ...(await inStores(context, refs))]);
}

/** Whether the value holds one query that names both sides of a join. */
function holdsBoth(value: unknown, both: RegExp): boolean {
  if (Array.isArray(value)) {
    return value.some((each) => holdsBoth(each, both));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const isQuery = QUERY_KEYS.some((key) => key in value);
  return (
    (isQuery && both.test(JSON.stringify(value))) ||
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
      return { measures: text };
    }
    throw error;
  }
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
  const any = (cubes: readonly string[]): string =>
    String.raw`(?<![\w.])(?:${cubes.join("|")})\.[a-z]`;
  const both = new RegExp(String.raw`^(?=[\s\S]*${any(left)})(?=[\s\S]*${any(right)})`);
  const reaches = new RegExp(String.raw`\{(?:${right.join("|")})[.}]`);
  const rightPattern = new RegExp(any(right));
  const files = await filesNaming(context.repoDir, (text) => rightPattern.test(text));
  const repoUses = files
    .filter(
      ({ file, text }) =>
        /^(?:apps|hubs|workflows)\//.test(file) && holdsBoth(readYamlOrText(text), both),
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
  const tasks = (await liveRoutines(context)).filter(({ task }) => inStore(task));
  return useWords([
    ...(await placesOf(context, repoUses)),
    ...built,
    ...(await storesHolding(context, inStore, inStore)),
    ...tasks.map((routine) => ownedUse(context, "routine", routine)),
  ]);
}

/** Refuses removing a join while any app, hub, draft, alert, or metric reads both sides together. */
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

/**
 * Rewrites every alert that holds the name. Its time of change stays, since a check due before that
 * time would never run.
 */
async function renameInAlerts(context: Context, rename: StoreRename): Promise<Use[]> {
  const done: Use[] = [];
  for (const alert of (await context.alerts?.list()) ?? []) {
    const next = changerOf(rename, { source: JSON.stringify(alert.query) })(alert);
    if (JSON.stringify(next) !== JSON.stringify(alert) && Value.Check(Alert, next)) {
      await context.alerts?.update(next);
      done.push(ownedUse(context, "alert", alert));
    }
  }
  return done;
}

/** How often a routine its owner is editing at the same moment is read again. */
const ROUTINE_TRIES = 3;

type RoutineText = Pick<StoredRoutine, "prompt" | "skillInputs" | "task">;

/** The routine's words with the new name, or undefined when its task can't hold it. */
function renamedText(
  rename: StoreRename,
  { prompt, skillInputs, task = null }: StoredRoutine,
): RoutineText | undefined {
  const { swap } = rename;
  const swapped: unknown = task && changerOf(rename, taskSql(task))(task);
  return Value.Check(Type.Union([TaskCall, Type.Null()]), swapped)
    ? {
        task: swapped,
        prompt: prompt === null ? null : swap(prompt),
        skillInputs: Object.fromEntries(
          Object.entries(skillInputs).map(([key, value]) => [key, swap(value)]),
        ),
      }
    : undefined;
}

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
    if (
      JSON.stringify([routineText({ ...routine, ...text }), text.task]) ===
      JSON.stringify([routineText(routine), routine.task ?? null])
    ) {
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
      const use = ownedUse(context, "routine", routine);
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

/**
 * Renames it in every draft of an app, a function, a component, or a workflow, every alert, routine,
 * personal skill, and Home that holds it, and returns what it changed, after the uses given, in words a person can
 * check. Personal skills go last: one unreadable record stops them, and the rest is then done.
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
  const workflows = await workflowDrafts.rewrite(context, (flow) => {
    const swap = (text: string): string => changeFlow(text, rename.swap);
    const next = changerOf({ ...rename, swap }, taskSql(flow))(flow);
    return Value.Check(NamedWorkflow, next) ? next : flow;
  });
  return useWords([
    ...before,
    ...(await Promise.all(drafts.map(async (id) => appDraftUse(context, id)))),
    ...functions.map((name) => sharedDraftUse("function", name)),
    ...components.map((name) => sharedDraftUse("component", name)),
    ...workflows.map((name) => sharedDraftUse("workflow", name)),
    ...(await renameInAlerts(context, rename)),
    ...(await renameInRoutines(context, rename)),
    ...(await renameOnHomes(context, rename)),
    ...renamePersonal(context, rename.swap).map((skill) => personalSkillUse(context, skill)),
  ]);
}
