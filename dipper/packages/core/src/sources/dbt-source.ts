// Raw table declarations shared by source.declare and published pipes. Both write the same
// dbt source format, with a type and a personal-data decision for every declared column.
import Type, { type Static, type TArray, type TRecord, type TString } from "typebox";
import { Document, isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import { CommandError } from "../errors.ts";
import { repoText, type RepoFile } from "../repo/files.ts";
import { projectFiles } from "../marts/dbt.ts";
import { WRITTEN_OUT } from "../repo/yaml-print.ts";

/** Each declared table names the columns its publisher marked as personal data. */
export function piiInput(description: string): TRecord<string, TArray<TString>> {
  return Type.Record(Type.String(), Type.Array(Type.String()), { description });
}
export type PiiDecisions = Static<ReturnType<typeof piiInput>>;

const commaJoined = (names: readonly string[]): string => names.join(", ");

/** A table to declare, each column with the type the source declares for it. */
export interface DeclaredTable {
  readonly name: string;
  readonly columns: Readonly<Record<string, string>>;
}

/** A dbt source to write: one load's raw tables. */
export interface DeclaredSource {
  readonly name: string;
  readonly description: string;
  /** The schema the tables are in. */
  readonly schema: string;
  /** What wrote the tables, in the words a refusal uses. */
  readonly by: {
    readonly subject: "check" | "load" | "dataset";
    readonly verb: "loaded" | "wrote" | "holds";
  };
  /** What its tables are of, as each table's description says it: "pipe loads" or "load writes". */
  readonly loads: string;
  /** The file's opening comment, which says who wrote it and how a model reads a table. */
  readonly comment: string;
}

/** A declared table cannot be built without an explicit decision, even an empty list. */
function tableOf({ name, columns }: DeclaredTable, loads: string, flagged: readonly string[]) {
  const unknown = flagged.filter((column) => columns[column] === undefined);
  if (unknown.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${name} has no column named ${commaJoined(unknown)}. Its columns are ${commaJoined(Object.keys(columns))}.`,
    );
  }
  return {
    name,
    description: `The ${name} table the ${loads}.`,
    columns: Object.entries(columns).map(([column, type]) => ({
      name: column,
      data_type: type,
      config: { meta: { pii: flagged.includes(column) } },
    })),
  };
}

type WrittenTable = ReturnType<typeof tableOf>;

/** A pipe declares every checked table. A load declares only the tables the person named. */
function tablesFor(
  source: DeclaredSource,
  available: readonly DeclaredTable[],
  pii: PiiDecisions,
  which: "all" | "named",
): WrittenTable[] {
  const { subject, verb } = source.by;
  const found = available.map(({ name }) => name);
  const decisions = new Map(Object.entries(pii));
  if (which === "named" && decisions.size === 0) {
    throw new CommandError(
      "invalid_input",
      `Name at least one table in pii, with an empty list where no column holds personal data. The ${subject} ${verb} ${commaJoined(found)}.`,
    );
  }
  const missing = which === "all" ? found.filter((name) => !decisions.has(name)) : [];
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Say which columns hold personal data in ${commaJoined(missing)} too: pii names every table the ${subject} ${verb}, with an empty list where none does.`,
    );
  }
  const strangers = [...decisions.keys()].filter((name) => !found.includes(name));
  if (strangers.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The ${subject} ${verb} no table named ${commaJoined(strangers)}. It ${verb} ${commaJoined(found)}.`,
    );
  }
  return available.flatMap((table) => {
    const flagged = decisions.get(table.name);
    return flagged === undefined ? [] : [tableOf(table, source.loads, flagged)];
  });
}

function freshText(source: DeclaredSource, tables: readonly WrittenTable[]): string {
  const { name, description, schema } = source;
  const doc = new Document(
    { version: 2, sources: [{ name, description, schema, tables }] },
    WRITTEN_OUT,
  );
  doc.commentBefore = source.comment;
  return doc.toString({ lineWidth: 100 });
}

/** A new sources file declaring every table from the pipe check. */
export function declaredText(
  source: DeclaredSource,
  tables: readonly DeclaredTable[],
  pii: PiiDecisions,
): string {
  return freshText(source, tablesFor(source, tables, pii, "all"));
}

interface UpdateOptions {
  readonly keep: (table: string) => boolean;
  readonly file: string;
}

/** Decide once before the write lock. Apply those same decisions to the file under the lock. */
export function planDeclaration(
  source: DeclaredSource,
  available: readonly DeclaredTable[],
  pii: PiiDecisions,
): {
  readonly names: readonly string[];
  readonly write: (before: string | undefined, options: UpdateOptions) => string;
} {
  const tables = tablesFor(source, available, pii, "named");
  return {
    names: tables.map(({ name }) => name),
    write: (before, options) =>
      before === undefined
        ? freshText(source, tables)
        : updateText(before, source, tables, options),
  };
}

function existingTableName(item: unknown): string | undefined {
  if (!isMap(item)) {
    return undefined;
  }
  const value: unknown = item.get("name");
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
}

function mergeTableNodes(
  doc: Document.Parsed,
  existing: readonly unknown[],
  updates: ReadonlyMap<string, WrittenTable>,
  keep: (table: string) => boolean,
): unknown[] {
  const seen = new Set<string>();
  const merged: unknown[] = [];
  for (const item of existing) {
    const name = existingTableName(item);
    if (name === undefined) {
      merged.push(item);
      continue;
    }
    const key = name.toLowerCase();
    const updated = updates.get(key);
    if (updated !== undefined) {
      if (!seen.has(key)) {
        merged.push(doc.createNode(updated, WRITTEN_OUT));
        seen.add(key);
      }
      continue;
    }
    if (keep(name)) {
      merged.push(item);
    }
  }
  for (const [key, table] of updates) {
    if (!seen.has(key)) {
      merged.push(doc.createNode(table, WRITTEN_OUT));
    }
  }
  return merged;
}

function updateSourceEntry(
  doc: Document.Parsed,
  entry: YAMLMap,
  updates: ReadonlyMap<string, WrittenTable>,
  context: UpdateOptions & { readonly source: DeclaredSource },
): void {
  if (entry.get("schema") !== context.source.schema) {
    entry.set("schema", context.source.schema);
  }
  const tablesNode: unknown = entry.get("tables", true);
  if (tablesNode === undefined) {
    entry.set("tables", doc.createNode([...updates.values()], WRITTEN_OUT));
    return;
  }
  if (!isSeq(tablesNode)) {
    throw new CommandError(
      "invalid_input",
      `${context.file}'s ${context.source.name} tables entry isn't a list. Fix it before declaring tables again.`,
    );
  }
  tablesNode.items = mergeTableNodes(doc, tablesNode.items, updates, context.keep);
}

/** Preserve unselected tables and comments unless keep says the table has been removed. */
function updateText(
  before: string,
  source: DeclaredSource,
  selected: readonly WrittenTable[],
  options: UpdateOptions,
): string {
  const doc = parseDocument(before);
  if (doc.errors.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${options.file} doesn't parse as YAML. Fix it before declaring tables again.`,
    );
  }
  const sources: unknown = doc.get("sources", true);
  if (!isSeq(sources)) {
    throw new CommandError(
      "invalid_input",
      `${options.file} has no sources list. Fix it before declaring tables again.`,
    );
  }
  const updates = new Map(selected.map((table) => [table.name.toLowerCase(), table]));
  const entry: unknown = sources.items.find(
    (each) => isMap(each) && String(each.get("name")).toLowerCase() === source.name.toLowerCase(),
  );
  if (isMap(entry)) {
    updateSourceEntry(doc, entry, updates, { ...options, source });
  } else {
    sources.items.push(
      doc.createNode(
        {
          name: source.name,
          description: source.description,
          schema: source.schema,
          tables: [...updates.values()],
        },
        WRITTEN_OUT,
      ),
    );
  }
  return doc.toString({ lineWidth: 100 });
}

/** The dbt source's name source.declare gives a load's dataset: the dataset's without raw_. */
export const declaredNameOf = (dataset: string): string =>
  dataset.toLowerCase().replace(/^raw_/u, "");

/** The expression a staging model reads a declared table with. */
export const sourceRead = (source: string, table: string): string =>
  `{{ source('${source}', '${table}') }}`;

const stagingFolder = (source: string): string => `staging/${source}`;

/** Dipper Connectors reserves the double underscore for the break between source and table. */
export function stagingFor(source: string, table: string): { model: string; folder: string } {
  return {
    model: `stg_${source}__${table.toLowerCase().replace(/_{2,}/gu, "_")}`,
    folder: stagingFolder(source),
  };
}

/**
 * Where a source's file goes in the client repo's dbt project, by the source's name, which a
 * pipe's is its own. Undefined for a client repo with no dbt project, which nothing can model yet.
 */
export async function sourceFile(repoDir: string, source: string): Promise<string | undefined> {
  if ((await repoText(repoDir, "transform/dbt_project.yml")) === undefined) {
    return undefined;
  }
  const { folders } = await projectFiles(repoDir);
  return `${folders[0] ?? "transform/models"}/${stagingFolder(source)}/_${source}__sources.yml`;
}

/** The source's file in the client repo with its text, or undefined where the repo has none. */
export async function declaredFile(repoDir: string, source: string): Promise<RepoFile | undefined> {
  const file = await sourceFile(repoDir, source);
  const text = file === undefined ? undefined : await repoText(repoDir, file);
  return file === undefined || text === undefined ? undefined : { file, text };
}
