// The client's marts as its dbt project describes them: the YAML beside the models in transform/
// in the client repo. Dipper reads warehouse data only through Cube (concept/data-stack.md), so
// these files are all it knows of a table no cube is on yet: its columns, and from dbt's tests,
// which column is its key and which point to another mart.
import { readdir } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { checkDbtFile } from "../dbt/declarations.ts";
import { CommandError } from "../errors.ts";
import { ifMissing } from "../repo/files.ts";
import { liveFiles, namesUnder, perFile, type LiveFile } from "../repo/live-files.ts";
import { checkYaml } from "../parse.ts";
import { layerOf, readLayerFolders, type Layer } from "./layer.ts";
import { schemaOf } from "./schema.ts";

/** Where a client repo keeps its dbt project (concept/hosting.md). */
const DBT_DIR = "transform";

const Project = Type.Object({
  name: Type.Optional(Type.String()),
  "model-paths": Type.Optional(Type.Array(Type.String())),
  "snapshot-paths": Type.Optional(Type.Array(Type.String())),
  "seed-paths": Type.Optional(Type.Array(Type.String())),
  /** The config tree, read for each model's schema. */
  models: Type.Optional(Type.Unknown()),
});

const Column = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  data_type: Type.Optional(Type.String()),
  /** dbt's tests on the column. `tests` is the spelling before dbt 1.8. */
  data_tests: Type.Optional(Type.Array(Type.Unknown())),
  tests: Type.Optional(Type.Array(Type.Unknown())),
  /** Where a column is flagged as personal data: `meta`, or `config.meta` from dbt 1.10. */
  meta: Type.Optional(Type.Unknown()),
  config: Type.Optional(Type.Unknown()),
});

const Pii = Type.Object({ pii: Type.Literal(true) });
const PiiInConfig = Type.Object({ meta: Pii });

const Model = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  columns: Type.Optional(Type.Array(Column)),
  /** dbt's tests on the model. `tests` is the spelling before dbt 1.8. */
  data_tests: Type.Optional(Type.Array(Type.Unknown())),
  tests: Type.Optional(Type.Array(Type.Unknown())),
});

const Columns = Type.Object({ columns: Type.Array(Type.String(), { minItems: 1 }) });
/** A test that no two rows share the columns' values, with its columns under `arguments` or beside them. */
const UniqueCombination = Type.Object({
  unique_combination: Type.Union([Columns, Type.Object({ arguments: Columns })]),
});

const SourceTable = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  columns: Type.Optional(Type.Array(Column)),
});
const Source = Type.Object({
  name: Type.String(),
  tables: Type.Optional(Type.Array(SourceTable)),
});
const SourceFile = Type.Object({ sources: Type.Optional(Type.Array(Source)) });

const SchemaFile = Type.Object({ models: Type.Optional(Type.Array(Model)) });

/** A seed or snapshot in YAML: a model's entry, with the schema its config may name. */
const Built = Type.Object({
  ...Model.properties,
  config: Type.Optional(Type.Object({ schema: Type.Optional(Type.String()) })),
});
const BuiltFile = Type.Object({
  seeds: Type.Optional(Type.Array(Built)),
  snapshots: Type.Optional(Type.Array(Built)),
});

const Target = Type.Object({ to: Type.String(), field: Type.String() });
/** A relationships test, with its target under `arguments` or, before dbt 1.10, beside it. */
const Relationship = Type.Object({ relationships: Target });
const RelationshipWithArguments = Type.Object({
  relationships: Type.Object({ arguments: Target }),
});
const Values = Type.Object({
  values: Type.Array(Type.Union([Type.String(), Type.Number(), Type.Boolean()])),
});
const Accepted = Type.Object({
  accepted_values: Type.Union([Type.Object({ arguments: Values }), Values]),
});

/** A column of a mart, as far as the dbt project says. */
export interface MartColumn {
  readonly name: string;
  readonly description?: string;
  /** The column's type, where the YAML gives one. */
  readonly type?: string;
  /** Whether a dbt test checks that no two rows share a value. */
  readonly unique: boolean;
  /** Whether a dbt test checks that no row is empty. */
  readonly notNull: boolean;
  /** The mart and column a relationships test says each value is found in. */
  readonly references?: { readonly mart: string; readonly column: string };
  /** The values an accepted_values test allows. */
  readonly acceptedValues?: (string | number | boolean)[];
  /** True when the YAML flags the column as personal data, with `meta: { pii: true }`. */
  readonly pii?: true;
}

/** A dbt model in the client repo. */
export interface Mart {
  readonly name: string;
  /** The YAML file that describes it, or its SQL file when none does. */
  readonly file: string;
  readonly description?: string;
  /** Its layer, from the folder its SQL sits in (dbt_layers in dipper.config.yaml), or else its name's prefix. */
  readonly layer: Layer;
  readonly columns: readonly MartColumn[];
  /** The sets of columns a model-level dbt test checks no two rows share, such as [day, market]. */
  readonly uniqueTogether?: readonly (readonly string[])[];
  /** Set for a dbt seed or snapshot, which a cube can be on as on a model. */
  readonly resource?: "seed" | "snapshot";
}

/** The columns of each model-level test that no two rows share them. */
function uniqueTogetherOf(tests: readonly unknown[]): string[][] {
  return tests.flatMap((test) => {
    if (!Value.Check(UniqueCombination, test)) {
      return [];
    }
    const found = test.unique_combination;
    return ["arguments" in found ? found.arguments.columns : found.columns];
  });
}

/** A test's name: the test itself when it is written as a word, or the one key it has. */
function testName(test: unknown): string | undefined {
  if (typeof test === "string") {
    return test;
  }
  return Value.Check(Type.Record(Type.String(), Type.Unknown()), test)
    ? Object.keys(test)[0]
    : undefined;
}

/** What a relationships test points to, or undefined for any other test. */
function targetOf(test: unknown): Static<typeof Target> | undefined {
  if (Value.Check(RelationshipWithArguments, test)) {
    return test.relationships.arguments;
  }
  return Value.Check(Relationship, test) ? test.relationships : undefined;
}

/** The model a `ref('model')` or `ref('package', 'model')` names. Undefined for a source. */
function referencedModel(to: string): string | undefined {
  return /^\s*ref\((?:\s*['"][^'"]+['"]\s*,)?\s*['"]([^'"]+)['"]\s*\)\s*$/.exec(to)?.[1];
}

function referencesOf(tests: readonly unknown[]): MartColumn["references"] {
  for (const test of tests) {
    const target = targetOf(test);
    const mart = target === undefined ? undefined : referencedModel(target.to);
    if (target !== undefined && mart !== undefined) {
      return { mart, column: target.field };
    }
  }
  return undefined;
}

/** The values an accepted_values test allows, or undefined where none checks the column. */
function acceptedOf(tests: readonly unknown[]): MartColumn["acceptedValues"] {
  const test = tests.find((each) => Value.Check(Accepted, each));
  if (!Value.Check(Accepted, test)) {
    return undefined;
  }
  const found = test.accepted_values;
  return "arguments" in found ? found.arguments.values : found.values;
}

function columnOf(column: Static<typeof Column>): MartColumn {
  const tests = [...(column.data_tests ?? []), ...(column.tests ?? [])];
  const names = tests.map(testName);
  const references = referencesOf(tests);
  const accepted = acceptedOf(tests);
  const description = column.description?.trim();
  return {
    name: column.name,
    ...(description === undefined ? {} : { description }),
    ...(column.data_type === undefined ? {} : { type: column.data_type }),
    unique: names.includes("unique"),
    notNull: names.includes("not_null"),
    ...(references === undefined ? {} : { references }),
    ...(accepted === undefined ? {} : { acceptedValues: accepted }),
    ...(Value.Check(Pii, column.meta) || Value.Check(PiiInConfig, column.config)
      ? { pii: true as const }
      : {}),
  };
}

/** A model as one YAML file describes it, before its layer is known. */
export type Described = Omit<Mart, "layer">;

function modelFile(file: string, text: string) {
  const checked = checkDbtFile(SchemaFile, text, {});
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `${file} has problems, so Dipper can't read the marts: ${checked.problems.join("; ")}`,
    );
  }
  const models = (checked.value.models ?? []).map((model) => describedOf(file, model));
  return { models, value: checked.value };
}

/** The models one YAML file describes. Throws when it can't be read as dbt's. */
export function martsIn(file: string, text: string): Described[] {
  return modelFile(file, text).models;
}

/** A model, seed, or snapshot as its YAML entry describes it. */
function describedOf(file: string, model: Static<typeof Model>): Described {
  const description = model.description?.trim();
  const together = uniqueTogetherOf([...(model.data_tests ?? []), ...(model.tests ?? [])]);
  return {
    name: model.name,
    file,
    ...(description === undefined ? {} : { description }),
    columns: (model.columns ?? []).map(columnOf),
    ...(together.length === 0 ? {} : { uniqueTogether: together }),
  };
}

/** The seeds and snapshots of one YAML file in a seed or snapshot folder. Skips one dbt can't read. */
const builtIn = perFile(({ file, text }): { entry: Static<typeof Built>; mart: Mart }[] => {
  const checked = checkYaml(BuiltFile, text, {});
  if ("problems" in checked) {
    return [];
  }
  const { seeds = [], snapshots = [] } = checked.value;
  const as = (resource: "seed" | "snapshot") => (entry: Static<typeof Built>) => ({
    entry,
    mart: { ...describedOf(file, entry), layer: "mart" as const, resource },
  });
  return [...seeds.map(as("seed")), ...snapshots.map(as("snapshot"))];
});

/** Every seed and snapshot the project's YAML describes, with the schema its config names. */
async function readBuilt(repoDir: string): Promise<{ entry: Static<typeof Built>; mart: Mart }[]> {
  const project = await readProject(repoDir);
  const files = await filesUnder(repoDir, [
    ...(project["seed-paths"] ?? ["seeds"]),
    ...(project["snapshot-paths"] ?? ["snapshots"]),
  ]);
  const yaml = files.map(({ file }) => file).filter((file) => /\.ya?ml$/.test(file));
  return (await liveFiles(repoDir, yaml)).flatMap(builtIn);
}

/**
 * Everything a cube can be on: the project's models, as readMarts reads them, and its seeds and
 * snapshots as their YAML describes them. Throws not_found when the repo has no dbt project.
 */
export async function readRelations(repoDir: string): Promise<Mart[]> {
  const [models, built] = await Promise.all([readMarts(repoDir), readBuilt(repoDir)]);
  const names = new Set(models.map(({ name }) => name));
  const more = built.map(({ mart }) => mart).filter(({ name }) => !names.has(name));
  return [...models, ...more].sort((a, b) => a.name.localeCompare(b.name));
}

const projectIn = perFile(({ file, text }): Static<typeof Project> => {
  const checked = checkYaml(Project, text, {});
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `${file} has problems, so Dipper can't read the marts: ${checked.problems.join("; ")}`,
    );
  }
  return checked.value;
});

/** dbt_project.yml. Throws when it can't be read as dbt's. */
async function readProject(repoDir: string): Promise<Static<typeof Project>> {
  const [entry] = await liveFiles(repoDir, [`${DBT_DIR}/dbt_project.yml`]);
  return entry === undefined ? {} : projectIn(entry);
}

/** A file in one of the project's model folders. */
interface ModelFile {
  /** Its path in the client repo, such as transform/models/marts/fct_orders.sql. */
  readonly file: string;
  /** Its path in the model folder, such as marts/fct_orders.sql. */
  readonly inFolder: string;
}

/** Every file under the folders the project's `model-paths` name: `models` unless it names others. */
async function modelFiles(repoDir: string, project: Static<typeof Project>): Promise<ModelFile[]> {
  return filesUnder(repoDir, project["model-paths"] ?? ["models"]);
}

/** The files with their text, leaving out one deleted since the folder was listed. */
async function withText(
  repoDir: string,
  files: readonly ModelFile[],
): Promise<(ModelFile & { readonly entry: LiveFile })[]> {
  const entries = await liveFiles(
    repoDir,
    files.map(({ file }) => file),
  );
  const byFile = new Map(entries.map((entry) => [entry.file, entry]));
  return files.flatMap((each) => {
    const entry = byFile.get(each.file);
    return entry === undefined ? [] : [{ ...each, entry }];
  });
}

/** Every file under the project's folders, each a path in the project such as models. */
async function filesUnder(repoDir: string, folders: readonly string[]): Promise<ModelFile[]> {
  const found = await Promise.all(
    folders.map(async (folder) => {
      const names = await namesUnder(repoDir, `${DBT_DIR}/${folder}`);
      return names.map((name) => ({ file: `${DBT_DIR}/${folder}/${name}`, inFolder: name }));
    }),
  );
  return found.flat().sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * The project's model folders, each as a path in the client repo such as transform/models, and
 * every file under them. Throws when dbt_project.yml can't be read.
 */
export async function projectFiles(
  repoDir: string,
): Promise<{ folders: string[]; files: string[] }> {
  const project = await readProject(repoDir);
  return {
    folders: (project["model-paths"] ?? ["models"]).map((folder) => `${DBT_DIR}/${folder}`),
    files: (await modelFiles(repoDir, project)).map(({ file }) => file),
  };
}

/**
 * The project's snapshot folders, each as a path in the client repo such as transform/snapshots,
 * and every file under them. Throws when dbt_project.yml can't be read.
 */
export async function snapshotFiles(
  repoDir: string,
): Promise<{ folders: string[]; files: string[] }> {
  return foldersOf(repoDir, (await readProject(repoDir))["snapshot-paths"] ?? ["snapshots"]);
}

/**
 * The project's seed folders, each as a path in the client repo such as transform/seeds, and
 * every file under them. Throws when dbt_project.yml can't be read.
 */
export async function seedFiles(repoDir: string): Promise<{ folders: string[]; files: string[] }> {
  return foldersOf(repoDir, (await readProject(repoDir))["seed-paths"] ?? ["seeds"]);
}

/** The project's folders as paths in the client repo, and every file under them. */
async function foldersOf(
  repoDir: string,
  paths: readonly string[],
): Promise<{ folders: string[]; files: string[] }> {
  return {
    folders: paths.map((folder) => `${DBT_DIR}/${folder}`),
    files: (await filesUnder(repoDir, paths)).map(({ file }) => file),
  };
}

/** Each SQL model in the project's model paths, by its name. */
export async function modelSqlFiles(
  repoDir: string,
): Promise<{ readonly name: string; readonly entry: LiveFile }[]> {
  const { files } = await projectFiles(repoDir);
  const sql = await liveFiles(
    repoDir,
    files.filter((file) => file.endsWith(".sql")),
  );
  return sql.map((entry) => ({ name: basename(entry.file, ".sql"), entry }));
}

/** Read each SQL model in the project's model paths, keeping only what the caller needs. */
export async function mapModelSql<T>(
  repoDir: string,
  inspect: (name: string, sql: string) => T,
): Promise<T[]> {
  return (await modelSqlFiles(repoDir)).map(({ name, entry }) => inspect(name, entry.text));
}

/** The schema dbt builds each model in, by the model's name, where the project's files name one. */
export async function readSchemas(repoDir: string): Promise<Map<string, string>> {
  const project = await readProject(repoDir);
  const sql = (await modelFiles(repoDir, project)).filter(({ file }) => file.endsWith(".sql"));
  const named = (await withText(repoDir, sql)).map(({ inFolder, entry }) => {
    const path = inFolder.replace(/\.sql$/, "").split(sep);
    const schema = schemaOf(project, path, entry.text);
    return schema === undefined ? [] : [{ name: path.at(-1) ?? "", schema }];
  });
  const built = (await readBuilt(repoDir)).flatMap(({ entry }) =>
    entry.config?.schema === undefined ? [] : [{ name: entry.name, schema: entry.config.schema }],
  );
  return new Map([...built, ...named.flat()].map(({ name, schema }) => [name, schema]));
}

const PASS_THROUGH_SOURCE =
  /^\s*select\s+\*\s+from\s+\{\{-?\s*source\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)\s*-?\}\}\s*;?\s*$/iu;

function stripLeadingNoise(sql: string): string {
  return sql
    .replace(/\{#[\s\S]*?#\}/gu, " ")
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/--[^\n]*/gu, " ")
    .replace(/\{\{-?\s*config\s*\([\s\S]*?\)\s*-?\}\}/giu, " ");
}

/** The source a model's SQL passes through whole, as source.table, if it does only that. */
const sourceKeyIn = perFile(({ text }): string | undefined => {
  const match = PASS_THROUGH_SOURCE.exec(stripLeadingNoise(text));
  return match?.[1] === undefined || match[2] === undefined ? undefined : `${match[1]}.${match[2]}`;
});

function sourceColumnsIn(value: unknown): [string, MartColumn[]][] {
  if (!Value.Check(SourceFile, value)) {
    return [];
  }
  return (value.sources ?? []).flatMap((source) =>
    (source.tables ?? []).map((table): [string, MartColumn[]] => [
      `${source.name}.${table.name}`,
      (table.columns ?? []).map(columnOf),
    ]),
  );
}

/** What one YAML file in the model folders describes, worked out once until the file changes. */
const describedIn = perFile(({ file, text }) => {
  // A single file can describe both models and sources. Parse once, then
  // check the two schemas independently so a bad source still leaves the models.
  const { models, value } = modelFile(file, text);
  return { models, sources: sourceColumnsIn(value) };
});

async function inheritSourceColumns(
  repoDir: string,
  marts: Mart[],
  sqlByName: ReadonlyMap<string, string>,
  sourceColumns: ReadonlyMap<string, readonly MartColumn[]>,
): Promise<Mart[]> {
  if (sourceColumns.size === 0) {
    return marts;
  }
  const undescribed = marts.flatMap(({ name, columns }) => {
    const file = columns.length > 0 ? undefined : sqlByName.get(name);
    return file === undefined ? [] : [file];
  });
  const keys = new Map(
    (await liveFiles(repoDir, undescribed)).map((entry) => [entry.file, sourceKeyIn(entry)]),
  );
  return marts.map((mart) => {
    const key = mart.columns.length > 0 ? undefined : keys.get(sqlByName.get(mart.name) ?? "");
    const columns = key === undefined ? undefined : sourceColumns.get(key);
    return columns === undefined || columns.length === 0 ? mart : { ...mart, columns };
  });
}

/**
 * Every model in the client repo's dbt project, by name. A model no YAML describes has no columns,
 * unless its SQL is a pass-through select * from a declared source whose YAML lists columns.
 * Throws not_found when the repo has no dbt project.
 */
export async function readMarts(repoDir: string): Promise<Mart[]> {
  const project = await readdir(join(repoDir, DBT_DIR)).catch(ifMissing(undefined));
  if (project === undefined) {
    throw new CommandError(
      "not_found",
      `This client repo has no dbt project in ${DBT_DIR}, so Dipper can't list its marts.`,
    );
  }
  const [files, folders] = await Promise.all([
    readProject(repoDir).then(async (dbt) => modelFiles(repoDir, dbt)),
    readLayerFolders(repoDir),
  ]);
  const sql = files.filter(({ file }) => file.endsWith(".sql"));
  const sqlByName = new Map(sql.map(({ file }) => [basename(file, ".sql"), file]));
  // A model's layer is where its SQL sits; a model with no SQL file goes by its YAML's folder.
  const layers = new Map(
    sql.map(({ file, inFolder }) => [basename(file, ".sql"), layerOf(inFolder, folders)]),
  );
  const yaml = (
    await withText(
      repoDir,
      files.filter(({ file }) => /\.ya?ml$/.test(file)),
    )
  ).map(({ inFolder, entry }) => ({ inFolder, ...describedIn(entry) }));
  const described = yaml.flatMap(({ inFolder, models }) =>
    models.map((mart) => ({
      ...mart,
      layer: layers.get(mart.name) ?? layerOf(inFolder, folders),
    })),
  );
  const sourceColumns = new Map(yaml.flatMap(({ sources }) => sources));
  const names = new Set(described.map(({ name }) => name));
  const bare = sql
    .map(({ file, inFolder }) => ({
      name: basename(file, ".sql"),
      file,
      layer: layerOf(inFolder, folders),
      columns: [],
    }))
    .filter(({ name }) => !names.has(name));
  const all = await inheritSourceColumns(
    repoDir,
    [...described, ...bare],
    sqlByName,
    sourceColumns,
  );
  return all.sort((a, b) => a.name.localeCompare(b.name));
}
