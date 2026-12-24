// Everything outside a cube that reads or stores a Cube model reference
// (concept/metrics.md#changing-or-removing-one, #renaming-one, #joining-cubes): the apps, hubs,
// skills, and settings in the client repo, other cubes' SQL, app drafts, people's alerts, and
// people's Home choices. One module owns both finding references and rewriting external stores so
// every reference-bearing surface stays in sync.
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { metricRefs } from "./home/references.ts";
import { homeUses, type HomeUses } from "./home/desk-store.ts";
import { Alert } from "./alerts/schema.ts";
import type { AlertStore } from "./alerts/store.ts";
import { customFilesHash, readCustomFiles } from "./apps/custom/files.ts";
import { rewriteAppDrafts } from "./apps/drafts/draft.ts";
import type { DraftBody } from "./apps/drafts/schema.ts";
import type { Context } from "./command.ts";
import { CommandError } from "./errors.ts";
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
import { ifMissing, repoText, type RepoFile } from "./repo/files.ts";
import { hashOf } from "./drafts/text-edit.ts";
import { nextRevision } from "./schedule/store.ts";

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
      text: (await repoText(repoDir, file)) ?? "",
    })),
  );
  return read.filter(({ text }) => matches(text));
}

/** "the app sales" for apps/sales/app.yaml, "the hub team" for hubs/team.yaml, or a top-level file. */
function placeOf(file: string): string {
  // An app or a skill is a folder, and a hub is one file: either way its id comes first.
  const [folder, id = ""] = file.split("/");
  const noun = FOLDERS.find(([name]) => name === folder)?.[1];
  return noun === undefined ? file : `the ${noun} ${id.replace(/\.ya?ml$/, "")}`;
}

/** The apps, hubs, and skills whose files name it, and the top-level files that do. */
async function inRepo(repoDir: string, refs: Refs): Promise<string[]> {
  const files = await filesNaming(repoDir, (text) => textUses(text, refs));
  return [...new Set(files.map(({ file }) => placeOf(file)))];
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

/** Whether any string or key in a stored value names it, treating derived/alert `sql` as DuckDB SQL. */
function valueMatches(value: unknown, refs: Refs, sqlContext?: SqlContext, isSql = false): boolean {
  if (typeof value === "string") {
    return isSql ? sqlUses(value, refs, sqlContext) : textUses(value, refs);
  }
  if (Array.isArray(value)) {
    return value.some((each) => valueMatches(each, refs, sqlContext));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(
    ([key, each]) => textUses(key, refs) || valueMatches(each, refs, sqlContext, key === "sql"),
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

/** Which Home layouts use it, without naming the people. */
function homesWords({ team, people }: HomeUses): string[] {
  const layouts = team ? ["the starting Home layout"] : [];
  if (people > 0) {
    layouts.push(people === 1 ? "one person's Home" : `the Home of ${String(people)} people`);
  }
  return layouts;
}

/** The app drafts and the alerts that hold it. */
async function storesHolding(
  context: Context,
  inDraft: (draft: DraftBody) => boolean,
  inAlert: (alert: Alert) => boolean,
): Promise<string[]> {
  const apps = (await context.drafts?.list()) ?? [];
  const alerts = (await context.alerts?.list()) ?? [];
  return [
    ...apps.filter(inDraft).map(({ app }) => `the draft of the app ${app}`),
    ...alerts.filter(inAlert).map(({ name, owner }) => `${owner}'s alert "${name}"`),
  ];
}

/** What Dipper keeps outside the repo that names it: drafts, alerts, and Home choices. */
async function inStores(context: Context, refs: Refs): Promise<string[]> {
  const held = await storesHolding(
    context,
    (draft) => valueMatches(draft, refs, draftSqlContext(draft)),
    (alert) => valueMatches(alert, refs, { source: JSON.stringify(alert.query) }),
  );
  const layouts = (await context.homeDesks?.all()) ?? [];
  const using = layouts.filter(({ data }) => valueMatches(metricRefs(data.layout.items), refs));
  return [...held, ...homesWords(homeUses(using))];
}

/** The model's other members whose SQL names it by full name, `{short}`, or `CUBE.short`. */
function inModel(model: readonly Located[], target: MemberTarget): string[] {
  const full = `${target.cube}.${target.member}`;
  return model.flatMap(({ cube }) =>
    membersOf(cube)
      .filter((member) => `${cube.name}.${member.name}` !== full)
      .filter((member) =>
        sqlOf(member).some((sql) => usesMemberInModelSql(sql, target, cube.name === target.cube)),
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
  const refs = memberRefs(target);
  return [
    ...(await inRepo(context.repoDir, refs)),
    ...inModel(searched, target),
    ...(await inStores(context, refs)),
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
  const refs = cubeRefs({ cube: cubeName, ...(members === undefined ? {} : { members }) });
  const built = model.flatMap(({ cube }) =>
    cube.name === cubeName
      ? []
      : membersOf(cube)
          .filter((member) => sqlOf(member).some((sql) => textUses(sql, refs)))
          .map((member) => `${cube.name}.${member.name}`),
  );
  return [...(await inRepo(context.repoDir, refs)), ...built, ...(await inStores(context, refs))];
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
      ({ file, text }) => /^(?:apps|hubs)\//.test(file) && holdsBoth(readYamlOrText(text), both),
    )
    .map(({ file }) => placeOf(file));
  const built = model.flatMap(({ cube }) =>
    left.includes(cube.name)
      ? membersOf(cube)
          .filter((member) => sqlOf(member).some((sql) => reaches.test(sql)))
          .map((member) => `${cube.name}.${member.name}`)
      : [],
  );
  const inStore = (each: unknown): boolean => holdsBoth(each, both);
  return [...new Set(repoUses), ...built, ...(await storesHolding(context, inStore, inStore))];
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

/** Hashes kept in the stores, each with the one the rename gave the same content. */
type MovedHashes = ReadonlyMap<string, string>;

/** The hash a custom app's draft keeps of all its published files, for each app rewritten. */
async function movedPackages(
  repoDir: string,
  files: readonly Rewritten[],
): Promise<[string, string][]> {
  const ids = new Set(files.flatMap(({ file }) => /^apps\/([^/]+)\//.exec(file)?.[1] ?? []));
  return Promise.all(
    [...ids].map(async (id): Promise<[string, string]> => {
      const now = await readCustomFiles(repoDir, id);
      const before = { ...now };
      for (const { file, before: text } of files) {
        const path = file.slice(`apps/${id}/`.length);
        if (file.startsWith(`apps/${id}/`) && Object.hasOwn(now, path)) {
          before[path] = text;
        }
      }
      return [customFilesHash(before), customFilesHash(now)];
    }),
  );
}

/** What a rename does to anything kept: the name swapped, and file hashes moved to the new files. */
function changerOf(
  { swap, swapSql }: StoreRename,
  hashes: MovedHashes,
  sqlContext?: SqlContext,
): (value: unknown) => unknown {
  const changers: StringChangers = {
    text: (text) => hashes.get(text) ?? swap(text),
    sql: (sql) => swapSql(sql, sqlContext),
  };
  return (value) => mapStrings(value, changers);
}

/** Rewrites the alert if it holds the name, and says whether it did. */
async function renameInAlert(
  { alerts, now }: { readonly alerts: AlertStore; readonly now: () => Date },
  listed: Alert,
  rename: StoreRename,
  hashes: MovedHashes,
): Promise<boolean> {
  // An alert that changes meanwhile is read and rewritten again, so it never keeps the old name.
  for (let alert: Alert | undefined = listed; alert; alert = await alerts.get(alert.id)) {
    const next = changerOf(rename, hashes, { source: JSON.stringify(alert.query) })(alert);
    if (JSON.stringify(next) === JSON.stringify(alert) || !Value.Check(Alert, next)) {
      return false;
    }
    const written = { ...next, updatedAt: nextRevision(alert.updatedAt, now()) };
    if (await alerts.update(written, alert.updatedAt)) {
      return true;
    }
  }
  return false;
}

/** Rewrites every alert that holds the name, and says whose. */
async function renameInAlerts(
  { alerts, now }: Context,
  rename: StoreRename,
  hashes: MovedHashes,
): Promise<string[]> {
  const done: string[] = [];
  for (const alert of (await alerts?.list()) ?? []) {
    if (alerts !== undefined && (await renameInAlert({ alerts, now }, alert, rename, hashes))) {
      done.push(`${alert.owner}'s alert "${alert.name}"`);
    }
  }
  return done;
}

/** Whose Home held it, in words, or nothing when nobody's did. */
async function renameOnHomes(context: Context, { metrics }: StoreRename): Promise<string[]> {
  if (context.homeDesks === undefined || metrics.length === 0) {
    return [];
  }
  return homesWords(await context.homeDesks.rename(new Map(metrics)));
}

/**
 * Renames it in every draft of an app, every alert, and every person's Home
 * that holds it, and returns what it changed, in words a person can check.
 */
export async function renameInStores(context: Context, rename: StoreRename): Promise<string[]> {
  // A draft notes the hashes of the published files it began from, which the rename rewrote.
  const hashes = new Map([
    ...rename.files.map(({ before, text }) => [hashOf(before), hashOf(text)] as const),
    ...(await movedPackages(context.repoDir, rename.files)),
  ]);
  const drafts = await rewriteAppDrafts(context, (draft) =>
    changerOf(rename, hashes, draftSqlContext(draft))(draft),
  );
  return [
    ...drafts.map((id) => `the draft of the app ${id}`),
    ...(await renameInAlerts(context, rename, hashes)),
    ...(await renameOnHomes(context, rename)),
  ];
}
