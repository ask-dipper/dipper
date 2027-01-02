// The files a drafted dbt seed writes in the client repo (concept/data-stack.md#seeds): its CSV,
// seeds/<name>.csv, and its entry in the YAML beside it, which gives each column its type,
// description, and pii decision, and builds it in the seeds schema. Changing a published seed
// replaces its whole CSV and its YAML entry; the other seeds a YAML file describes stay as they were.
import { createHash } from "node:crypto";
import { basename, posix } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Document } from "yaml";
import { CommandError } from "../errors.ts";
import { repoText, type RepoChange, type RepoFile } from "../repo/files.ts";
import { fileTexts, seedFiles, YAML } from "../marts/dbt.ts";
import { entryNodeOf, keyTests, typedColumn, withEntry } from "./files.ts";
import { entryRemoval } from "./remove.ts";
import { prepareSeedCsv, previewCsv, type PreparedSeed } from "./csv-preview.ts";
import { SEED_FILE_CAP } from "./seed-csv.ts";
import { SeedDraft } from "./seed.ts";
import { ColumnYaml, piiOf } from "./watched.ts";
import { yamlIn } from "./yaml-text.ts";

/** The schema dbt builds a seed in, which Dipper Connectors' namespace goes before. */
const SEED_SCHEMA = "seeds";

const Entry = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  data_tests: Type.Optional(Type.Array(Type.Unknown())),
  columns: Type.Optional(
    Type.Array(
      Type.Object({
        ...ColumnYaml.properties,
        data_tests: Type.Optional(Type.Array(Type.Unknown())),
      }),
    ),
  ),
  config: Type.Optional(
    Type.Object({ column_types: Type.Optional(Type.Record(Type.String(), Type.String())) }),
  ),
});

const SeedsYaml = Type.Object({ seeds: Type.Optional(Type.Array(Entry)) });

/** A column of a published seed as its YAML describes it: its type and its pii decision. */
export interface DescribedColumn {
  readonly name: string;
  readonly type: string | undefined;
  readonly pii: boolean | undefined;
}

/** A seed the project has: its CSV file, and the YAML file that describes it, where one does. */
interface ProjectSeed {
  readonly yamlText?: string;
  readonly entry?: Static<typeof Entry>;
  readonly csv: string | undefined;
  readonly yaml: string | undefined;
  readonly columns: readonly DescribedColumn[];
}

/** The seeds in the project's seed folders: each CSV by its name, and each YAML entry. */
async function projectSeeds(repoDir: string) {
  const { folders, files } = await seedFiles(repoDir);
  const csv = new Map(
    files.filter((file) => file.endsWith(".csv")).map((file) => [basename(file, ".csv"), file]),
  );
  const entries = (await fileTexts(repoDir, files, YAML)).flatMap(({ file, text }) => {
    const value = yamlIn({ file, text });
    const described = Value.Check(SeedsYaml, value) ? (value.seeds ?? []) : [];
    return described.map((entry) => ({ file, entry, yamlText: text }));
  });
  return { folders, csv, entries };
}

/** The name of every seed the project has, by its CSV or its YAML entry. */
export async function seedNames(repoDir: string): Promise<string[]> {
  const { csv, entries } = await projectSeeds(repoDir);
  return [...new Set([...csv.keys(), ...entries.map(({ entry }) => entry.name)])];
}

/** One published seed, by its name, or undefined when the project has none by that name. */
async function projectSeed(repoDir: string, name: string): Promise<ProjectSeed | undefined> {
  const { csv, entries } = await projectSeeds(repoDir);
  const described = entries.find(({ entry }) => entry.name === name);
  const file = csv.get(name);
  if (file === undefined && described === undefined) {
    return undefined;
  }
  const types = described?.entry.config?.column_types ?? {};
  const columns = (described?.entry.columns ?? []).map((column) => ({
    name: column.name,
    type: column.data_type ?? types[column.name],
    pii: piiOf(column),
  }));
  return {
    csv: file,
    yaml: described?.file,
    columns,
    ...(described && { entry: described.entry, yamlText: described.yamlText }),
  };
}

/** One published seed with its CSV's text, each undefined where the project has none. */
async function seedWithCsv(repoDir: string, name: string) {
  const project = await projectSeed(repoDir, name);
  const csv = project?.csv === undefined ? undefined : await repoText(repoDir, project.csv);
  return { project, csv };
}

/** A published seed's table as its CSV holds it now, and its columns as its YAML describes them. */
export interface PublishedSeed {
  readonly csv: string;
  readonly columns: readonly DescribedColumn[];
}

/** The seed as the project has it now, or undefined when it has no CSV by that name. */
export async function publishedSeed(
  repoDir: string,
  name: string,
): Promise<PublishedSeed | undefined> {
  const { project, csv } = await seedWithCsv(repoDir, name);
  return project === undefined || csv === undefined ? undefined : { csv, columns: project.columns };
}

interface SeedFacts {
  readonly file: string;
  readonly header: string[];
  readonly rows: number;
  readonly yamlFile?: string;
  readonly yaml?: string;
}

/** A published seed's files as dbt.get shows them: the YAML's text, and the CSV without its rows. */
export async function seedRead(repoDir: string, name: string): Promise<SeedFacts | undefined> {
  const { project, csv } = await seedWithCsv(repoDir, name);
  if (project?.csv === undefined || csv === undefined) {
    return undefined;
  }
  const { header, rows } = previewCsv(csv);
  return {
    file: project.csv,
    header,
    rows,
    ...(project.yaml !== undefined &&
      project.yamlText !== undefined && { yamlFile: project.yaml, yaml: project.yamlText }),
  };
}

const Combined = Type.Object({
  unique_combination: Type.Object({
    arguments: Type.Object({ columns: Type.Array(Type.String()) }),
  }),
});

/** Recover the key Dipper wrote, including its compound uniqueness test. */
function seedKey(entry: Static<typeof Entry>) {
  const combined = entry.data_tests?.find((test) => Value.Check(Combined, test));
  if (combined) {
    return combined.unique_combination.arguments.columns;
  }
  const single = entry.columns?.find((column) => column.data_tests?.includes("unique") === true);
  return single && [single.name];
}

interface SeedBase {
  project: ProjectSeed | undefined;
  csv: string | undefined;
  hash: string;
}
export async function seedBase(repoDir: string, name: string): Promise<SeedBase> {
  const { project, csv } = await seedWithCsv(repoDir, name);
  const hash = createHash("sha256")
    .update(JSON.stringify([project?.csv, csv, project?.yaml, project?.yamlText]))
    .digest("hex");
  return { project, csv, hash };
}

export function publishedDefinition(base: SeedBase, seed: string): SeedDraft {
  const entry = base.project?.entry;
  if (!entry || base.csv === undefined || entry.description === undefined || !entry.columns) {
    throw new CommandError(
      "invalid_input",
      "Row edits need an existing seed with a Dipper column definition.",
    );
  }
  const columns = entry.columns.map((column) => {
    const type = column.data_type ?? entry.config?.column_types?.[column.name];
    const pii = piiOf(column);
    if (type === undefined || column.description === undefined || pii === undefined) {
      throw new CommandError(
        "invalid_input",
        "Row edits need described, typed columns with a personal-data decision.",
      );
    }
    return { name: column.name, description: column.description, type, pii };
  });
  const key = seedKey(entry);
  const draft = {
    seed,
    csv: base.csv,
    description: entry.description,
    columns,
    ...(key && { key }),
  };
  const [error] = Value.Errors(SeedDraft, draft);
  if (error) {
    throw new CommandError(
      "invalid_input",
      `Invalid seed definition at ${error.instancePath}: ${error.message}.`,
    );
  }
  return draft;
}

export function verifySeedBase(actual: string, expected: string): void {
  if (actual !== expected) {
    throw new CommandError(
      "conflict",
      "The published seed changed. Review the current seed and start a fresh draft.",
    );
  }
}

/** Refuses a key that names a column the seed doesn't have. */
function mustHaveKey(draft: SeedDraft): void {
  const names = new Set(draft.columns.map(({ name }) => name));
  const unknown = (draft.key ?? []).filter((name) => !names.has(name));
  if (unknown.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The key must name columns of the seed, and these aren't: ${unknown.join(", ")}.`,
    );
  }
}

/** dbt's tests on a column: a single key column is unique and never empty, each of a key's never empty. */
function testsOf(name: string, key: readonly string[]): string[] {
  if (!key.includes(name)) {
    return [];
  }
  return key.length === 1 ? ["unique", "not_null"] : ["not_null"];
}

/** The seed's entry in a YAML file's seeds list. */
function entryOf(draft: SeedDraft): Record<string, unknown> {
  const key = draft.key ?? [];
  return {
    name: draft.seed,
    description: draft.description,
    config: {
      schema: SEED_SCHEMA,
      column_types: Object.fromEntries(draft.columns.map(({ name, type }) => [name, type])),
    },
    ...keyTests(draft.seed, key),
    columns: draft.columns.map((column) =>
      typedColumn(column, { meta: { pii: column.pii }, tests: testsOf(column.name, key) }),
    ),
  };
}

/** What a drafted seed writes, its table, and whether the project has it already. */
export interface SeedFiles {
  readonly csv: RepoFile;
  readonly yaml: RepoFile;
  /** Its CSV, then its YAML. */
  readonly files: readonly RepoFile[];
  readonly table: PreparedSeed;
  readonly changes: boolean;
}

/**
 * The CSV and the YAML file the draft writes. Throws invalid_input for CSV over the cap, or one
 * whose header doesn't name the draft's columns in order, has a row of the wrong length, or has no
 * rows, and for a key that isn't the seed's columns.
 */
async function checkedTable(repoDir: string, draft: SeedDraft) {
  if (draft.rowEdit) {
    verifySeedBase((await seedBase(repoDir, draft.seed)).hash, draft.rowEdit.base);
  }
  const bytes = Buffer.byteLength(draft.csv);
  if (bytes > SEED_FILE_CAP) {
    throw new CommandError(
      "invalid_input",
      `The CSV is ${bytes.toLocaleString("en-US")} bytes, over ${SEED_FILE_CAP.toLocaleString("en-US")} bytes, the most a seed holds.`,
    );
  }
  const table = prepareSeedCsv(draft.csv, {
    columns: draft.columns.map(({ name }) => name),
    cap: SEED_FILE_CAP,
  });
  mustHaveKey(draft);
  return table;
}

function seedYamlText(yaml: string, before: string | undefined, draft: SeedDraft): string {
  if (draft.rowEdit?.keepYaml === true && before !== undefined) {
    return before;
  }
  return withEntry(yaml, before, {
    list: "seeds" as const,
    name: draft.seed,
    node: (doc: Document) => entryNodeOf(doc, entryOf(draft)),
  });
}

export async function seedFilesOf(
  repoDir: string,
  draft: SeedDraft,
  written?: ReadonlyMap<string, string>,
): Promise<SeedFiles> {
  const table = await checkedTable(repoDir, draft);
  const [{ folders }, published] = await Promise.all([
    seedFiles(repoDir),
    projectSeed(repoDir, draft.seed),
  ]);
  const csv = published?.csv ?? `${folders[0] ?? "transform/seeds"}/${draft.seed}.csv`;
  const yaml = published?.yaml ?? posix.join(posix.dirname(csv), `${draft.seed}.yml`);
  const before = written?.get(yaml) ?? (await repoText(repoDir, yaml));
  const files = {
    csv: { file: csv, text: table.text },
    yaml: { file: yaml, text: seedYamlText(yaml, before, draft) },
  };
  return {
    ...files,
    files: [files.csv, files.yaml],
    table,
    changes: published?.csv !== undefined,
  };
}

/** The files removing the seed changes: its CSV goes, and its YAML entry, or the whole file with it. */
export async function seedRemoval(repoDir: string, name: string): Promise<RepoChange[]> {
  const seed = await projectSeed(repoDir, name);
  if (seed?.csv === undefined) {
    throw new CommandError("not_found", `The dbt project has no seed named ${name}.`);
  }
  return [
    { file: seed.csv, text: undefined },
    ...(seed.yaml === undefined
      ? []
      : [await entryRemoval(repoDir, seed.yaml, { list: "seeds", name })]),
  ];
}
