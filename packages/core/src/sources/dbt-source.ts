// Raw table declarations shared by source.declare and published pipes. Both write the same
// dbt source format, with a type and a personal-data decision for every declared column.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static, type TArray, type TRecord, type TString } from "typebox";
import { Document, isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import { CommandError } from "../errors.ts";
import { ifMissing } from "../repo/files.ts";
import { projectFiles } from "../marts/dbt.ts";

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

/** Refuses pii decisions that name a column a table doesn't have. */
function mustHaveColumns(tables: readonly DeclaredTable[], pii: PiiDecisions): void {
  for (const { name, columns } of tables) {
    const unknown = (pii[name] ?? []).filter((column) => columns[column] === undefined);
    if (unknown.length > 0) {
      throw new CommandError(
        "invalid_input",
        `${name} has no column named ${commaJoined(unknown)}. Its columns are ${commaJoined(Object.keys(columns))}.`,
      );
    }
  }
}

/** Refuses decisions that skip a table to declare, or name a table or column there isn't. */
function mustDecideAll(
  { subject, verb }: DeclaredSource["by"],
  tables: readonly DeclaredTable[],
  pii: PiiDecisions,
): void {
  const found = tables.map(({ name }) => name);
  const missing = found.filter((name) => pii[name] === undefined);
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Say which columns hold personal data in ${commaJoined(missing)} too: pii names every table the ${subject} ${verb}, with an empty list where none does.`,
    );
  }
  const strangers = Object.keys(pii).filter((name) => !found.includes(name));
  if (strangers.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The ${subject} ${verb} no table named ${commaJoined(strangers)}. It ${verb} ${commaJoined(found)}.`,
    );
  }
  mustHaveColumns(tables, pii);
}

/** Picks only the tables named in `pii`, refusing an empty selection or unknown tables/columns. */
export function selectDeclaredTables(
  { subject, verb }: DeclaredSource["by"],
  available: readonly DeclaredTable[],
  pii: PiiDecisions,
): DeclaredTable[] {
  const names = Object.keys(pii);
  const found = available.map(({ name }) => name);
  if (names.length === 0) {
    throw new CommandError(
      "invalid_input",
      `Name at least one table in pii, with an empty list where no column holds personal data. The ${subject} ${verb} ${commaJoined(found)}.`,
    );
  }
  const strangers = names.filter((name) => !found.includes(name));
  if (strangers.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The ${subject} ${verb} no table named ${commaJoined(strangers)}. It ${verb} ${commaJoined(found)}.`,
    );
  }
  const selected = available.filter(({ name }) => pii[name] !== undefined);
  mustHaveColumns(selected, pii);
  return selected;
}

/** One table of the source, with each column's type and decision. */
function tableOf({ name, columns }: DeclaredTable, loads: string, flagged: readonly string[]) {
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

/** A sources file for these tables. Throws invalid_input for decisions that don't fit them. */
export function declaredText(
  source: DeclaredSource,
  tables: readonly DeclaredTable[],
  pii: PiiDecisions,
): string {
  mustDecideAll(source.by, tables, pii);
  const declared = {
    name: source.name,
    description: source.description,
    schema: source.schema,
    tables: tables.map((table) => tableOf(table, source.loads, pii[table.name] ?? [])),
  };
  const doc = new Document({ version: 2, sources: [declared] });
  doc.commentBefore = source.comment;
  return doc.toString({ lineWidth: 100 });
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
  updates: ReadonlyMap<string, ReturnType<typeof tableOf>>,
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
        merged.push(doc.createNode(updated));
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
      merged.push(doc.createNode(table));
    }
  }
  return merged;
}

function updateSourceEntry(
  doc: Document.Parsed,
  entry: YAMLMap,
  updates: ReadonlyMap<string, ReturnType<typeof tableOf>>,
  context: {
    readonly file: string;
    readonly source: DeclaredSource;
    readonly keep: (table: string) => boolean;
  },
): void {
  if (entry.get("schema") !== context.source.schema) {
    entry.set("schema", context.source.schema);
  }
  const tablesNode: unknown = entry.get("tables", true);
  if (tablesNode === undefined) {
    entry.set("tables", doc.createNode([...updates.values()]));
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

/**
 * Adds or updates `selected` in `before`, or writes a fresh sources file when `before` is missing.
 * Untouched existing tables stay as they were unless `keep(tableName)` returns false.
 */
export function upsertDeclaredText(
  before: string | undefined,
  source: DeclaredSource,
  selected: readonly DeclaredTable[],
  options: {
    readonly pii: PiiDecisions;
    readonly keep: (table: string) => boolean;
    readonly file: string;
  },
): string {
  if (before === undefined) {
    return declaredText(source, selected, options.pii);
  }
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
  const updates = new Map(
    selected.map((table) => [
      table.name.toLowerCase(),
      tableOf(table, source.loads, options.pii[table.name] ?? []),
    ]),
  );
  const entry: unknown = sources.items.find(
    (each) => isMap(each) && String(each.get("name")).toLowerCase() === source.name.toLowerCase(),
  );
  if (isMap(entry)) {
    updateSourceEntry(doc, entry, updates, {
      file: options.file,
      source,
      keep: options.keep,
    });
  } else {
    sources.items.push(
      doc.createNode({
        name: source.name,
        description: source.description,
        schema: source.schema,
        tables: [...updates.values()],
      }),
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

/** Pipelines reserves the double underscore for the break between source and table. */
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
  const project = await readFile(join(repoDir, "transform/dbt_project.yml"), "utf8").catch(
    ifMissing(undefined),
  );
  if (project === undefined) {
    return undefined;
  }
  const { folders } = await projectFiles(repoDir);
  return `${folders[0] ?? "transform/models"}/${stagingFolder(source)}/_${source}__sources.yml`;
}
