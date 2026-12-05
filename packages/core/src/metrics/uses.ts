// What uses a metric or a segment (concept/metrics.md#changing-or-removing-one): the apps, hubs,
// skills, and settings in the client repo, the rest of the model, drafts of apps,
// people's alerts, and the metrics people put on their Home. A change to one names
// them first, and one is removed only while nothing does, so nothing that reads it breaks.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { membersOf, type Located } from "../model/model.ts";
import {
  allMembersOf,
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
} from "../model/refs.ts";
import { draftSqlContext } from "./rename-stores.ts";

/** The folders of the client repo whose files can name a metric, with what each holds. */
const FOLDERS = [
  ["apps", "app"],
  ["hubs", "hub"],
  ["skills", "skill"],
] as const;

/** The files at the client repo's top that can name one. */
const FILES = ["dipper.config.yaml", "terms.yml", "events.yaml", "context.md"];

/** Every file under a folder, as paths from the folder. None where there is no such folder. */
async function filesUnder(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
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

/** A file of the client repo outside the model, with its text. */
export interface RepoFile {
  readonly file: string;
  readonly text: string;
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

interface ValueMatchers {
  readonly text: (value: string) => boolean;
  readonly sql: (value: string, context?: SqlContext) => boolean;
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
 * Everything outside the model that names one granularity of a time dimension, such as
 * orders.created_at.week_sunday, or orders_created_at_week_sunday in SQL.
 */
export async function usesOfGranularity(
  context: Context,
  name: string,
  granularity: string,
): Promise<string[]> {
  const [cube = "", member = ""] = name.split(".");
  const word = new RegExp(String.raw`(?<![\w.])${cube}[._]${member}[._]${granularity}(?!\w)`, "i");
  const text = (value: string): boolean => word.test(value);
  return [
    ...(await inRepo(context.repoDir, text)),
    ...(await inStores(context, { text, sql: text })),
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
