// Declared dbt sources in the client repo's dbt project (concept/connectors.md#declaring-raw-tables):
// reads every source YAML file under transform/'s model paths, returning each source, its tables,
// their column types, and personal-data (pii) decisions. Reads repo files only, never the warehouse.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { ColumnYaml, piiOf } from "../dbt/watched.ts";
import { CommandError } from "../errors.ts";
import { projectFiles } from "../marts/dbt.ts";
import { checkDbtFile } from "../dbt/declarations.ts";
import { repoText } from "../repo/files.ts";

const SourceTable = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  columns: Type.Optional(Type.Array(ColumnYaml)),
});

const SourceEntry = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  schema: Type.Optional(Type.String()),
  tables: Type.Optional(Type.Array(SourceTable)),
});

const SourcesFile = Type.Object({
  sources: Type.Optional(Type.Array(SourceEntry)),
});

/** One column of a declared dbt source table, with its type and personal-data flag if set. */
export const DeclaredSourceColumn = Type.Object({
  name: Type.String(),
  type: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  pii: Type.Optional(Type.Boolean()),
});
type DeclaredSourceColumn = Static<typeof DeclaredSourceColumn>;

/** One table of a declared dbt source. */
export interface DeclaredSourceTable {
  readonly name: string;
  readonly description?: string;
  readonly columns: readonly DeclaredSourceColumn[];
}

/** One dbt source entry declared in the client's dbt project. */
export interface DeclaredSourceEntry {
  readonly name: string;
  readonly schema?: string;
  readonly description?: string;
  readonly file: string;
  readonly tables: readonly DeclaredSourceTable[];
}

function columnOf(column: Static<typeof ColumnYaml>): DeclaredSourceColumn {
  const description = column.description?.trim();
  const pii = piiOf(column);
  return {
    name: column.name,
    ...(column.data_type === undefined ? {} : { type: column.data_type }),
    ...(description === undefined || description === "" ? {} : { description }),
    ...(pii === undefined ? {} : { pii }),
  };
}

function tableOf(table: Static<typeof SourceTable>): DeclaredSourceTable {
  const description = table.description?.trim();
  return {
    name: table.name,
    ...(description === undefined || description === "" ? {} : { description }),
    columns: (table.columns ?? []).map(columnOf),
  };
}

function sourcesIn(file: string, text: string): DeclaredSourceEntry[] {
  const checked = checkDbtFile(SourcesFile, text, {});
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `${file} has problems, so Dipper can't read its declared sources: ${checked.problems.join("; ")}`,
    );
  }
  return (checked.value.sources ?? []).map((entry) => {
    const description = entry.description?.trim();
    return {
      name: entry.name,
      ...(entry.schema === undefined ? {} : { schema: entry.schema }),
      ...(description === undefined || description === "" ? {} : { description }),
      file,
      tables: (entry.tables ?? []).map(tableOf).toSorted((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

/**
 * Every dbt source declared under the client repo's dbt project model paths, sorted by name.
 * Returns an empty list when the repo has no dbt project.
 */
export async function readDeclaredSources(repoDir: string): Promise<DeclaredSourceEntry[]> {
  if ((await repoText(repoDir, "transform/dbt_project.yml")) === undefined) {
    return [];
  }
  const { files } = await projectFiles(repoDir);
  const read = await Promise.all(
    files
      .filter((file) => /\.ya?ml$/u.test(file))
      .map(async (file) => sourcesIn(file, await readFile(join(repoDir, file), "utf8"))),
  );
  return read
    .flat()
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file));
}
