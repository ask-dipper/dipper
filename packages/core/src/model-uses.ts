// Everything outside a cube that reads or stores a Cube model reference
// (concept/metrics.md#changing-or-removing-one, #renaming-one, #joining-cubes): the apps, hubs,
// skills, and settings in the client repo, other cubes' SQL, app drafts, people's alerts, and
// people's Home choices. One module owns both finding references and rewriting external stores so
// every reference-bearing surface stays in sync.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { Alert } from "./alerts/schema.ts";
import { rewriteAppDrafts } from "./apps/drafts/draft.ts";
import { hashOf } from "./apps/drafts/replay.ts";
import type { DraftBody } from "./apps/drafts/schema.ts";
import type { Context } from "./command.ts";
import { CommandError } from "./errors.ts";
import { membersOf, type Located } from "./model/model.ts";
import {
  allMembersOf,
  datasetNamesInYaml,
  dottedCubePattern,
  granularitiesOf,
  sqlUsesCube,
  sqlUsesMember,
  textUsesCube,
  textUsesMember,
  usesMemberInModelSql,
  type CubeTarget,
  type MemberTarget,
  type SqlContext,
} from "./model/refs.ts";

/** The folders of the client repo whose files can name a Cube model member, with what each holds. */
const FOLDERS = [
  ["apps", "app"],
  ["hubs", "hub"],
  ["skills", "skill"],
] as const;

/** The files at the client repo's top that can name one. */
const FILES = ["dipper.config.yaml", "terms.yml", "events.yaml", "context.md"];

/** The keys a query holds its members under, for cross-join checks. */
const QUERY_KEYS = ["measures", "dimensions", "segments"];

/** A file of the client repo outside the model, with its text. */
export interface RepoFile {
  readonly file: string;
  readonly text: string;
}

/** One file of the client repo a rename rewrote. */
export interface Rewritten {
  readonly file: string;
  readonly before: string;
  readonly text: string;
}

/** A rename as the stores need it: how a text changes, the metrics renamed, and the files rewritten. */
export interface StoreRename {
  /** A text that names what is renamed, with the new name in its place. */
  readonly swap: (text: string) => string;
  /** A DuckDB SQL string (alert.sql or derived dataset sql) with flat column names renamed. */
  readonly swapSql: (sql: string, context?: SqlContext) => string;
  /** Each metric's full name before and after, for people's Home. */
  readonly metrics: readonly (readonly [from: string, to: string])[];
  readonly files: readonly Rewritten[];
}

interface ValueMatchers {
  readonly text: (value: string) => boolean;
  readonly sql: (value: string, context?: SqlContext) => boolean;
}

interface StringChangers {
  readonly text: (value: string) => string;
  readonly sql: (value: string) => string;
}

/** The rename plan compares two listings. Recursive readdir can return them in different orders. */
async function filesUnder(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
      .sort();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

/** A file's text, or nothing where there is no such file. */
async function textOf(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "";
    }
    throw error;
  }
}

/** Every file of the apps, hubs, and skills, and the top-level files, that matches. */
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
    [...inFolders.flat(), ...FILES].map(async (file) => ({
      file,
      text: await textOf(join(repoDir, file)),
    })),
  );
  return read.filter(({ text }) => matches(text));
}

/** The apps, hubs, and skills whose files match, and the top-level files that do. */
async function inRepo(repoDir: string, matches: (text: string) => boolean): Promise<string[]> {
  const found = await Promise.all(
    FOLDERS.map(async ([folder, noun]) => {
      const files = await filesUnder(join(repoDir, folder));
      const naming = await Promise.all(
        files.map(async (file) =>
          matches(await textOf(join(repoDir, folder, file))) ? [file] : [],
        ),
      );
      // An app or a skill is a folder, and a hub is one file: either way its id comes first.
      const ids = naming.flat().map((file) => (file.split("/")[0] ?? file).replace(/\.ya?ml$/, ""));
      return [...new Set(ids)].map((id) => `the ${noun} ${id}`);
    }),
  );
  const top = await Promise.all(
    FILES.map(async (file) => (matches(await textOf(join(repoDir, file))) ? [file] : [])),
  );
  return [...found.flat(), ...top.flat()];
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

/** Whether any string or key in a stored value matches, treating derived/alert `sql` as DuckDB SQL. */
function valueMatches(
  value: unknown,
  matchers: ValueMatchers,
  sqlContext?: SqlContext,
  isSql = false,
): boolean {
  if (typeof value === "string") {
    return isSql ? matchers.sql(value, sqlContext) : matchers.text(value);
  }
  if (Array.isArray(value)) {
    return value.some((each) => valueMatches(each, matchers, sqlContext));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(
    ([key, each]) => matchers.text(key) || valueMatches(each, matchers, sqlContext, key === "sql"),
  );
}

/** The value with every string in it, keys included, changed; derived/alert `sql` uses `sql`. */
function mapStrings(value: unknown, changers: StringChangers, isSql = false): unknown {
  if (typeof value === "string") {
    return isSql ? changers.sql(value) : changers.text(value);
  }
  if (Array.isArray(value)) {
    return value.map((each: unknown) => mapStrings(each, changers));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [
        changers.text(key),
        mapStrings(each, changers, key === "sql"),
      ]),
    );
  }
  return value;
}

/** How many people put it on their Home, in words, or nothing when nobody did. */
async function onHomes(context: Context, names: (value: unknown) => boolean): Promise<string[]> {
  const homes = (await context.homeChoices?.all()) ?? [];
  const count = homes.filter(names).length;
  if (count === 0) {
    return [];
  }
  return [count === 1 ? "one person's Home" : `the Home of ${String(count)} people`];
}

/** What Dipper keeps outside the repo that names it: drafts, alerts, and Home choices. */
async function inStores(context: Context, matchers: ValueMatchers): Promise<string[]> {
  const apps = (await context.drafts?.list()) ?? [];
  const alerts = (await context.alerts?.list()) ?? [];
  return [
    ...apps
      .filter((draft) => valueMatches(draft, matchers, draftSqlContext(draft)))
      .map(({ app }) => `the draft of the app ${app}`),
    ...alerts
      .filter((alert) => valueMatches(alert, matchers, { source: JSON.stringify(alert.query) }))
      .map(({ name, owner }) => `${owner}'s alert "${name}"`),
    ...(await onHomes(context, (home) => valueMatches(home, matchers))),
  ];
}

/** The model's other members whose SQL names it by full name, `{short}`, or `CUBE.short`. */
function inModel(model: readonly Located[], target: MemberTarget): string[] {
  const full = `${target.cube}.${target.member}`;
  return model.flatMap(({ cube }) =>
    membersOf(cube)
      .filter((member) => `${cube.name}.${member.name}` !== full)
      .filter(({ sql = "", filters = [] }) =>
        [sql, ...filters.map((filter) => filter.sql)].some((text) =>
          usesMemberInModelSql(text, target, cube.name === target.cube),
        ),
      )
      .map((member) => `${cube.name}.${member.name}`),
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
  const matchText = (text: string): boolean => textUsesMember(text, target);
  const matchSql = (sql: string, sqlContext?: SqlContext): boolean =>
    sqlUsesMember(sql, target, sqlContext);
  return [
    ...(await inRepo(context.repoDir, matchText)),
    ...inModel(searched, target),
    ...(await inStores(context, { text: matchText, sql: matchSql })),
  ];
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
  const target: CubeTarget =
    members === undefined ? { cube: cubeName } : { cube: cubeName, members };
  const dotted = dottedCubePattern(target);
  const matchText = (text: string): boolean => textUsesCube(text, target);
  const matchSql = (sql: string, sqlContext?: SqlContext): boolean =>
    sqlUsesCube(sql, target, sqlContext);
  const built = model.flatMap(({ cube }) =>
    cube.name === cubeName
      ? []
      : membersOf(cube)
          .filter(({ sql = "", filters = [] }) =>
            [sql, ...filters.map((filter) => filter.sql)].some((text) => dotted.test(text)),
          )
          .map((member) => `${cube.name}.${member.name}`),
  );
  return [
    ...(await inRepo(context.repoDir, matchText)),
    ...built,
    ...(await inStores(context, { text: matchText, sql: matchSql })),
  ];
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

/** "the app sales" for apps/sales/app.yaml, and "the hub team" for hubs/team.yaml. */
function appOrHubName(file: string): string | undefined {
  const [folder, id = ""] = file.split("/");
  const noun = folder === "apps" ? "app" : folder === "hubs" ? "hub" : undefined;
  return noun === undefined ? undefined : `the ${noun} ${id.replace(/\.ya?ml$/, "")}`;
}

/** What Dipper keeps outside the repo that holds a cross-join query: drafts and alerts. */
async function inStoresBoth(context: Context, both: RegExp): Promise<string[]> {
  const apps = (await context.drafts?.list()) ?? [];
  const alerts = (await context.alerts?.list()) ?? [];
  return [
    ...apps.filter((each) => holdsBoth(each, both)).map(({ app }) => `the draft of the app ${app}`),
    ...alerts
      .filter((each) => holdsBoth(each, both))
      .map(({ name, owner }) => `${owner}'s alert "${name}"`),
  ];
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
  const repoUses = files.flatMap(({ file, text }) => {
    const name = appOrHubName(file);
    return name !== undefined && holdsBoth(readYamlOrText(text), both) ? [name] : [];
  });
  const built = model.flatMap(({ cube }) =>
    left.includes(cube.name)
      ? membersOf(cube)
          .filter(({ sql = "", filters = [] }) =>
            [sql, ...filters.map((filter) => filter.sql)].some((text) => reaches.test(text)),
          )
          .map((member) => `${cube.name}.${member.name}`)
      : [],
  );
  return [...new Set(repoUses), ...built, ...(await inStoresBoth(context, both))];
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

/** Rewrites every alert that holds the name, and says whose. */
async function renameInAlerts(context: Context, rename: StoreRename): Promise<string[]> {
  const done: string[] = [];
  for (const alert of (await context.alerts?.list()) ?? []) {
    const next = changerOf(rename, { source: JSON.stringify(alert.query) })(alert);
    if (JSON.stringify(next) !== JSON.stringify(alert) && Value.Check(Alert, next)) {
      await context.alerts?.update({ ...next, updatedAt: context.now().toISOString() });
      done.push(`${alert.owner}'s alert "${alert.name}"`);
    }
  }
  return done;
}

/** Whose Home held it, in words, or nothing when nobody's did. */
async function renameOnHomes(context: Context, { metrics }: StoreRename): Promise<string[]> {
  const counts: number[] = [];
  for (const [from, to] of metrics) {
    counts.push((await context.homeChoices?.rename(from, to)) ?? 0);
  }
  const [only = 0] = counts;
  if (counts.every((count) => count === 0)) {
    return [];
  }
  // Several metrics may be on one person's Home, so their counts don't add up to people.
  if (counts.length > 1) {
    return ["people's Home"];
  }
  return [only === 1 ? "one person's Home" : `the Home of ${String(only)} people`];
}

/**
 * Renames it in every draft of an app, every alert, and every person's Home
 * that holds it, and returns what it changed, in words a person can check.
 */
export async function renameInStores(context: Context, rename: StoreRename): Promise<string[]> {
  const drafts = await rewriteAppDrafts(context, (draft) =>
    changerOf(rename, draftSqlContext(draft))(draft),
  );
  return [
    ...drafts.map((id) => `the draft of the app ${id}`),
    ...(await renameInAlerts(context, rename)),
    ...(await renameOnHomes(context, rename)),
  ];
}
