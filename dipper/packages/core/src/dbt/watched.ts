// What the client's dbt project says of the table a snapshot watches
// (concept/data-stack.md#snapshots): each column's description and pii decision, from the YAML
// that describes the model it reads with ref(), or the source it reads with source(). A cleaned
// table of Dipper Connectors' package isn't in the client's project, so the project says nothing of it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { parseDbtFile } from "../marts/declarations.ts";
import { projectFiles, YAML } from "../marts/dbt.ts";
import { CommandError } from "../errors.ts";
import type { Watched } from "./snapshot.ts";

/** A column as dbt's YAML describes it, where its pii decision is in meta or config.meta. */
export const ColumnYaml = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  data_type: Type.Optional(Type.String()),
  meta: Type.Optional(Type.Unknown()),
  config: Type.Optional(Type.Unknown()),
});

const Described = Type.Object({
  name: Type.String(),
  identifier: Type.Optional(Type.String()),
  columns: Type.Optional(Type.Array(ColumnYaml)),
});

const DescribingFile = Type.Object({
  models: Type.Optional(Type.Array(Described)),
  sources: Type.Optional(
    Type.Array(Type.Object({ name: Type.String(), tables: Type.Optional(Type.Array(Described)) })),
  ),
});

/** Logical raw relations a deleted dbt source file would remove, including auxiliary tables. */
export function declaredRelations({
  text,
  file,
}: {
  text: string;
  file: string;
}): { source: string; table: string }[] {
  const value: unknown = parse(text);
  if (!Value.Check(DescribingFile, value) || !value.sources) {
    throw new CommandError(
      "conflict",
      `Dipper cannot check the source declarations in ${file}; the file stays.`,
    );
  }
  return value.sources.flatMap(({ name, tables }) =>
    (tables ?? []).map(({ name: table }) => ({ source: name, table })),
  );
}

const Pii = Type.Object({ pii: Type.Boolean() });
const PiiInConfig = Type.Object({ meta: Pii });

/** A column of the watched table as its YAML describes it: what it holds and its pii decision. */
export interface WatchedColumn {
  readonly name: string;
  readonly description?: string;
  readonly pii?: boolean;
}

/** The pii decision a column's YAML gives, in `config.meta` or, before dbt 1.10, `meta`. */
export function piiOf(column: {
  readonly meta?: unknown;
  readonly config?: unknown;
}): boolean | undefined {
  if (Value.Check(PiiInConfig, column.config)) {
    return column.config.meta.pii;
  }
  return Value.Check(Pii, column.meta) ? column.meta.pii : undefined;
}

export function columnOf(column: Static<typeof ColumnYaml>): WatchedColumn {
  const description = column.description?.trim() ?? "";
  const pii = piiOf(column);
  return {
    name: column.name,
    ...(description === "" ? {} : { description }),
    ...(pii === undefined ? {} : { pii }),
  };
}

/** The entry that describes the watched table in one file's YAML, if it holds one. */
function describedIn(file: Static<typeof DescribingFile>, watched: Watched) {
  if ("ref" in watched) {
    return file.models?.find(({ name }) => name === watched.ref);
  }
  const source = file.sources?.find(({ name }) => name === watched.source);
  return source?.tables?.find(({ name }) => name === watched.table);
}

/** The table a snapshot watches: its name in the warehouse, and its described columns. */
export interface WatchedTable {
  readonly table: string;
  readonly columns: readonly WatchedColumn[];
}

/**
 * The watched table, with its columns in the order its YAML lists them. None when nothing in the
 * project's model folders describes it. A source can declare a table under another name, with its
 * own as the identifier. A YAML file that isn't dbt's is passed over.
 */
export async function watchedTable(repoDir: string, watched: Watched): Promise<WatchedTable> {
  const named = "ref" in watched ? watched.ref : watched.table;
  const { files } = await projectFiles(repoDir);
  for (const file of files.filter((each) => YAML.test(each))) {
    const value = parseDbtFile(await readFile(join(repoDir, file), "utf8"));
    const entry = Value.Check(DescribingFile, value) ? describedIn(value, watched) : undefined;
    if (entry !== undefined) {
      const table = "ref" in watched ? named : (entry.identifier ?? named);
      return { table, columns: (entry.columns ?? []).map(columnOf) };
    }
  }
  return { table: named, columns: [] };
}
