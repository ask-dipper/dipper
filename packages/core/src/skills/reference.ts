// A plugin's reference files (concept/plugins.md): the standard dbt models and cubes a built-in
// skill keeps in its reference/ folder, and those files as one client's repo holds them. They are
// real files, written for no client in particular: a model names a cleaned table as
// source('staging', table) and a cube's table as marts.<model>. Two things differ by client, and
// nothing else in a file changes: how a model names a cleaned table, and where a cube's table is.
// On Snowflake a third does: its name for the SHA-256 hash.
import { readdir, readFile } from "node:fs/promises";
import { ifMissing } from "../repo/files.ts";

/** The folder where a plugin's models go. */
export const PLUGIN_MODELS = "transform/models";

/** One reference file: its path in the reference/ folder, or in the client repo, and its text. */
export interface ReferenceFile {
  readonly path: string;
  readonly text: string;
}

/** A plugin's reference files, as its skill's folder holds them. */
export interface Reference {
  /** The skill's name, such as shopify-sales. */
  readonly name: string;
  /** The files in dbt/: models as .sql and what they declare as .yml, sorted by path. */
  readonly dbt: readonly ReferenceFile[];
  /** The files in cubes/, one cube each, sorted by path. */
  readonly cubes: readonly ReferenceFile[];
}

/** What changes in the dbt files for this client. */
export interface DbtTarget {
  /**
   * How the client's dbt project reaches Pipelines' cleaned tables: as models of the toolkit's dbt
   * package, named with ref(), or as tables of a dbt source with this name.
   */
  readonly staging: "ref" | { readonly source: string };
  /** The SQL the client's warehouse speaks. */
  readonly sql: "duckdb" | "snowflake";
}

export interface ReferenceTarget extends DbtTarget {
  /** Where the client's marts are, as a cube names a table: lake.marts or DB.SCHEMA. */
  readonly marts: string;
}

const BUILT_IN = new URL("built-in/", import.meta.url);

/** A folder's files, sorted by path. */
async function filesIn(folder: URL, under: string): Promise<ReferenceFile[]> {
  const names = (await readdir(new URL(`${under}/`, folder))).toSorted();
  return Promise.all(
    names.map(async (name) => ({
      path: `${under}/${name}`,
      text: await readFile(new URL(`${under}/${name}`, folder), "utf8"),
    })),
  );
}

/** A built-in skill's reference files, or undefined for a skill that has none. */
export async function referenceOf(name: string): Promise<Reference | undefined> {
  const folder = new URL(`${name}/reference/`, BUILT_IN);
  const found = await readdir(folder).catch(ifMissing(undefined));
  if (found === undefined) {
    return undefined;
  }
  const [dbt, cubes] = await Promise.all([filesIn(folder, "dbt"), filesIn(folder, "cubes")]);
  return { name, dbt, cubes };
}

const STAGING = /source\(\s*'staging'\s*,\s*'([a-z0-9_]+)'\s*\)/g;

/** The cleaned tables the reference models read, by name. */
export function stagedTables(reference: Reference): string[] {
  const found = reference.dbt.flatMap(({ text }) =>
    [...text.matchAll(STAGING)].map(([, name]) => name),
  );
  return [...new Set(found.filter((name) => name !== undefined))].toSorted();
}

/** A reference file's path without its dbt/ or cubes/ prefix. */
const fileName = (file: ReferenceFile): string => file.path.slice(file.path.indexOf("/") + 1);

/** A dbt file's text for the client. */
function dbtText(text: string, target: DbtTarget): string {
  const { staging } = target;
  const named = text.replace(STAGING, (_all, table: string) =>
    staging === "ref" ? `ref('${table}')` : `source('${staging.source}', '${table}')`,
  );
  return target.sql === "snowflake" ? named.replaceAll("sha256(", "sha2(") : named;
}

const byPath = (a: ReferenceFile, b: ReferenceFile): number => a.path.localeCompare(b.path);

/** Only the dbt files, at their paths in the client repo. */
export function renderDbt(reference: Reference, target: DbtTarget): ReferenceFile[] {
  const models = `${PLUGIN_MODELS}/marts/${reference.name.replaceAll("-", "_")}`;
  return reference.dbt
    .map((file) => ({ path: `${models}/${fileName(file)}`, text: dbtText(file.text, target) }))
    .toSorted(byPath);
}

function atMarts(text: string, marts: string): string {
  return text.replaceAll(
    /^(\s*sql_table: )marts\./gm,
    (_match, field: string) => `${field}${marts}.`,
  );
}

/** Only the cube files, at their paths in the client repo. */
export function renderCubes(reference: Reference, marts: string): ReferenceFile[] {
  return reference.cubes
    .map((file) => ({ path: `model/cubes/${fileName(file)}`, text: atMarts(file.text, marts) }))
    .toSorted(byPath);
}
