// The files a drafted dbt model writes in the client repo (concept/data-stack.md#changing-dbt-models):
// its SQL, its entry in the YAML that describes it, and the section dbt_project.yml needs for its
// layer where that is missing (layers.ts). A new model gets a file of each beside
// one another; a model the project has keeps its files, and only its own YAML entry changes, so
// the other models a YAML file describes stay as they were. Within the entry, what the draft has
// no field for stays too (kept.ts).
import { readFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { parseDocument, YAMLMap, YAMLSeq, type Document } from "yaml";
import { CommandError } from "../errors.ts";
import { projectFiles, readMarts } from "../marts/dbt.ts";
import { layerOf, readLayerFolders } from "../marts/layer.ts";
import { printYaml } from "../repo/yaml-print.ts";
import type { DbtColumn, DbtDraft } from "./draft.ts";
import { keptEntry } from "./kept.ts";
import { layerSection } from "./layers.ts";
import { readSql, type Reads } from "./sql.ts";

/** One file a draft writes: its path in the client repo and its new text. */
interface DraftFile {
  readonly file: string;
  readonly text: string;
}

/** What a draft writes, and what its SQL reads. */
export interface DraftFiles {
  readonly files: readonly DraftFile[];
  readonly reads: Reads;
  /** True when the project has the model already, so publishing changes it. */
  readonly changes: boolean;
  /** True when the model is a mart, by its folder (dbt_layers in dipper.config.yaml) or else its name. */
  readonly mart: boolean;
  /** Its SQL file's folders and name within its model folder, such as marts and dim_skus. */
  readonly path: readonly string[];
}

/** Where a new model goes when its draft names no folder. */
const MARTS = "marts";

/** dbt's tests on a column, as its YAML holds them. */
function testsOf(column: DbtColumn): unknown[] {
  const { references, acceptedValues } = column;
  return [
    ...(column.unique === true ? ["unique"] : []),
    ...(column.notNull === true ? ["not_null"] : []),
    ...(acceptedValues === undefined
      ? []
      : [{ accepted_values: { arguments: { values: acceptedValues } } }]),
    ...(references === undefined
      ? []
      : [
          {
            relationships: {
              arguments: { to: `ref('${references.model}')`, field: references.column },
            },
          },
        ]),
  ];
}

/** A column's meta: its pii decision, and what Pipelines' check asks a mart to declare. */
function metaOf({ pii, identity, temporal, currency }: DbtColumn): Record<string, unknown> {
  return {
    pii,
    ...(identity === undefined ? {} : { identity }),
    ...(temporal === undefined
      ? {}
      : { temporal: temporal.kind === "instant" ? { ...temporal, timezone: "UTC" } : temporal }),
    ...(currency === undefined ? {} : { currency: { column: currency } }),
  };
}

/** The model's own meta and tests: its owner, its grain, and its key or why it has none. */
function declaredOf(draft: DbtDraft): Record<string, unknown> {
  const { key, noKeyReason, owner } = draft;
  const meta = {
    ...(owner === undefined ? {} : { owner }),
    grain: draft.grain ?? draft.description,
    ...(key === undefined ? {} : { key }),
    ...(noKeyReason === undefined ? {} : { no_unique_key_reason: noKeyReason }),
  };
  const together =
    key !== undefined && key.length > 1
      ? [{ unique_combination: { name: `${draft.model}_unique_key`, arguments: { columns: key } } }]
      : [];
  return { config: { meta }, ...(together.length === 0 ? {} : { data_tests: together }) };
}

/** The model's entry in a YAML file's models list. */
function entryOf(draft: DbtDraft): Record<string, unknown> {
  return {
    name: draft.model,
    description: draft.description,
    ...declaredOf(draft),
    columns: draft.columns.map((column) =>
      typedColumn(column, { meta: metaOf(column), tests: testsOf(column) }),
    ),
  };
}

/** A model's or a seed's column in its YAML entry: its type, its meta, and its tests, if any. */
export function typedColumn(
  {
    name,
    description,
    type,
  }: { readonly name: string; readonly description: string; readonly type: string },
  { meta, tests }: { readonly meta: Record<string, unknown>; readonly tests: readonly unknown[] },
): Record<string, unknown> {
  return {
    name,
    description,
    data_type: type,
    config: { meta },
    ...(tests.length === 0 ? {} : { data_tests: tests }),
  };
}

/** A YAML entry as a node, with each column's config and plain tests on one line. */
export function entryNodeOf(doc: Document, entry: Record<string, unknown>): unknown {
  const node: unknown = doc.createNode(entry);
  const columns: unknown = node instanceof YAMLMap ? node.get("columns") : undefined;
  for (const column of columns instanceof YAMLSeq ? columns.items : []) {
    flowColumn(column);
  }
  return node;
}

/** A column's config on one line, and its tests too when none has settings of its own. */
function flowColumn(column: unknown): void {
  const config: unknown = column instanceof YAMLMap ? column.get("config") : undefined;
  const tests: unknown = column instanceof YAMLMap ? column.get("data_tests") : undefined;
  if (config instanceof YAMLMap) {
    config.flow = true;
  }
  if (tests instanceof YAMLSeq && tests.items.every((item) => !(item instanceof YAMLMap))) {
    tests.flow = true;
  }
}

/** One entry of a YAML file's list of models, snapshots, or seeds, by its name, and how to write it. */
export interface Entry {
  readonly list: "models" | "snapshots" | "seeds";
  readonly name: string;
  /** The entry's node, from what the file held for it, if anything. */
  readonly node: (doc: Document, was: unknown) => unknown;
}

/** A YAML file with the entry put in place of the one it had, or added at the end of its list. */
export function withEntry(file: string, text: string | undefined, entry: Entry): string {
  const { list, name } = entry;
  const doc = parseDocument(text ?? `${list}: []\n`);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_file", `${file} isn't YAML Dipper can read.`);
  }
  const items = doc.get(list);
  if (!(items instanceof YAMLSeq)) {
    doc.set(list, doc.createNode([]));
    return withEntry(file, printYaml(doc), entry);
  }
  items.flow = false;
  const at = items.items.findIndex((item) => item instanceof YAMLMap && item.get("name") === name);
  const held: unknown = items.items[at];
  const node = entry.node(doc, held instanceof YAMLMap ? held.toJSON() : undefined);
  if (at === -1) {
    items.add(node);
  } else {
    items.set(at, node);
  }
  return printYaml(doc);
}

/** The SQL as its file holds it: with one line break at the end. */
const sqlText = (sql: string): string => `${sql.trimEnd()}\n`;

/** Where the draft's files go: the model's own files where the project has it. */
interface Place {
  readonly sqlFile: string;
  readonly yamlFile: string;
  /** The YAML file's text now, unless it is new. */
  readonly before: string | undefined;
  readonly changes: boolean;
  readonly path: readonly string[];
}

/** Where a new model goes: the folder it names, or marts, in the project's first model folder. */
function newFolder(folders: readonly string[], draft: DbtDraft): string {
  return `${folders[0] ?? "transform/models"}/${draft.folder ?? MARTS}`;
}

/** Files other drafts written alongside this one already hold, by path. */
type Written = ReadonlyMap<string, string>;

async function textOf(repoDir: string, file: string, written: Written): Promise<string> {
  return written.get(file) ?? (await readFile(join(repoDir, file), "utf8"));
}

async function placeOf(repoDir: string, draft: DbtDraft, written: Written): Promise<Place> {
  const [marts, { folders, files }] = await Promise.all([
    readMarts(repoDir),
    projectFiles(repoDir),
  ]);
  const sqlFile = files.find((file) => basename(file) === `${draft.model}.sql`);
  const described = marts.find(({ name }) => name === draft.model)?.file ?? "";
  const yamlFile = /\.ya?ml$/.test(described) ? described : undefined;
  const own = sqlFile ?? yamlFile;
  const folder = own === undefined ? newFolder(folders, draft) : dirname(own);
  const sql = sqlFile ?? `${folder}/${draft.model}.sql`;
  const root = folders.find((each) => sql.startsWith(`${each}/`));
  const inFolder = root === undefined ? basename(sql) : sql.slice(root.length + 1);
  return {
    sqlFile: sql,
    path: inFolder.replace(/\.sql$/, "").split("/"),
    yamlFile: yamlFile ?? `${folder}/${draft.model}.yml`,
    before:
      yamlFile === undefined
        ? written.get(`${folder}/${draft.model}.yml`)
        : await textOf(repoDir, yamlFile, written),
    changes: own !== undefined,
  };
}

/**
 * What the draft writes. Throws invalid_input for SQL a drafted model may not hold.
 */
export async function draftFiles(
  repoDir: string,
  draft: DbtDraft,
  written: Written = new Map(),
): Promise<DraftFiles> {
  const read = readSql(draft.sql);
  if ("problems" in read) {
    throw new CommandError("invalid_input", read.problems.join(" "));
  }
  const place = await placeOf(repoDir, draft, written);
  const [section, layers] = await Promise.all([
    layerSection(repoDir, place.path, written),
    readLayerFolders(repoDir),
  ]);
  return {
    files: [
      { file: place.sqlFile, text: sqlText(draft.sql) },
      {
        file: place.yamlFile,
        text: withEntry(place.yamlFile, place.before, {
          list: "models",
          name: draft.model,
          node: (doc, was) => entryNodeOf(doc, keptEntry(was, entryOf(draft))),
        }),
      },
      ...(section === undefined ? [] : [section]),
    ],
    reads: read.reads,
    changes: place.changes,
    mart: layerOf(place.path.join(sep), layers) === "mart",
    path: place.path,
  };
}
