// The file a drafted dbt snapshot writes in the client repo (concept/data-stack.md#snapshots):
// its entry in a YAML file of the project's snapshot folder, snapshots/<name>.yml for a new one,
// in the YAML form dbt has read since 1.9. Each column takes its description and pii decision from
// the table it watches, a staging table's personal columns stay personal, and dbt's own columns
// take Dipper's. A published snapshot keeps its key, its strategy, and the table it watches.
import { basename } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { YAMLMap, YAMLSeq, type Document } from "yaml";
import type { Context } from "../command.ts";
import { hashOf, mustStillBe } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { repoText, type RepoChange, type RepoFile } from "../repo/files.ts";
import { fileTexts, projectFiles, seedFiles, snapshotFiles, SQL, YAML } from "../marts/dbt.ts";
import { entryNodeOf, withEntry } from "./files.ts";
import { entryRemoval } from "./remove.ts";
import { readsOf } from "../marts/feeds.ts";
import { withComparisonColumns } from "./sql-snapshot.ts";
import {
  relationOf,
  type SnapshotColumn,
  type SnapshotDraft,
  type SqlSnapshot,
  type StoredSnapshot,
  type Watched,
} from "./snapshot.ts";
import { publishedPii } from "./published.ts";
import { columnOf, ColumnYaml, watchedTable, type WatchedColumn } from "./watched.ts";
import { yamlIn } from "./yaml-text.ts";

/** The schema dbt builds a snapshot in, which Dipper Connectors' namespace goes before. */
export const SNAPSHOT_SCHEMA = "snapshots";

/** What dbt adds to every row of a snapshot, in Dipper's words. */
const DBT_COLUMNS: readonly SnapshotColumn[] = [
  {
    name: "dbt_scd_id",
    description: "Names one version of one record. dbt makes it.",
    pii: false,
  },
  {
    name: "dbt_updated_at",
    description: "When the build that recorded this version ran. dbt sets it.",
    pii: false,
  },
  {
    name: "dbt_valid_from",
    description:
      "When a build first saw this version: not when the change was made, which can be earlier.",
    pii: false,
  },
  {
    name: "dbt_valid_to",
    description:
      "When a build first saw the next version, so this one ended. Empty for the version current now.",
    pii: false,
  },
];

const Config = Type.Object({
  unique_key: Type.Optional(Type.Unknown()),
  strategy: Type.Optional(Type.Unknown()),
  schema: Type.Optional(Type.String()),
});

const Entry = Type.Object({
  name: Type.String(),
  relation: Type.Optional(Type.String()),
  config: Type.Optional(Config),
  columns: Type.Optional(Type.Unknown()),
});

const SnapshotFile = Type.Object({ snapshots: Type.Optional(Type.Array(Entry)) });

/** A snapshot the project has, as its YAML describes it. */
interface ProjectSnapshot {
  readonly name: string;
  readonly file: string;
  readonly relation: string | undefined;
  readonly key: unknown;
  readonly strategy: unknown;
  /** The schema it names, where it names one. */
  readonly schema: string | undefined;
  readonly columns: readonly WatchedColumn[];
}

const columnsIn = (value: unknown): WatchedColumn[] =>
  Value.Check(Type.Array(ColumnYaml), value) ? value.map(columnOf) : [];

/** Every snapshot the YAML files describe. */
async function yamlSnapshots(
  repoDir: string,
  files: readonly string[],
): Promise<ProjectSnapshot[]> {
  return (await fileTexts(repoDir, files, YAML)).flatMap(({ file, text }) => {
    const value = yamlIn({ file, text });
    const entries = Value.Check(SnapshotFile, value) ? (value.snapshots ?? []) : [];
    return entries.map(({ name, relation, config, columns }) => ({
      name,
      file,
      relation,
      key: config?.unique_key,
      strategy: config?.strategy,
      schema: config?.schema,
      columns: columnsIn(columns),
    }));
  });
}

/** Every snapshot the project's YAML describes, and the SQL files of the older form, by path. */
async function projectSnapshots(
  repoDir: string,
): Promise<{ snapshots: ProjectSnapshot[]; folders: string[]; sql: string[] }> {
  const { folders, files } = await snapshotFiles(repoDir);
  return {
    snapshots: await yamlSnapshots(repoDir, files),
    folders,
    sql: files.filter((file) => file.endsWith(".sql")),
  };
}

/** Index legacy snapshots by declaration, even when the file has a different name. */
async function sqlEntries(repoDir: string, sql: readonly string[]) {
  return (await fileTexts(repoDir, sql, SQL)).flatMap(({ file, text }) =>
    snapshotBlocks(file, text).map(({ name, block }) => ({ name, block, file, text })),
  );
}

export async function snapshotNames(repoDir: string): Promise<string[]> {
  const { snapshots, sql } = await projectSnapshots(repoDir);
  return [...snapshots, ...(await sqlEntries(repoDir, sql))].map(({ name }) => name);
}

/** Each snapshot block of an older form SQL file, by its declared name, or the file's name. */
function snapshotBlocks(file: string, text: string): { name: string; block: string }[] {
  const blocks = [
    ...text.matchAll(/\{%-?\s*snapshot\s+(\w+)\s*-?%\}([\s\S]*?)\{%-?\s*endsnapshot\s*-?%\}/g),
  ];
  return blocks.length === 0
    ? [{ name: basename(file, ".sql"), block: text }]
    : blocks.map(([, name = "", body = ""]) => ({ name, block: body }));
}

/** Every snapshot the YAML under the model, seed, and snapshot folders describes, where dbt reads it. */
async function everyYamlSnapshot(repoDir: string): Promise<ProjectSnapshot[]> {
  const folders = await Promise.all([projectFiles(repoDir), seedFiles(repoDir)]);
  const [inFolders, ...others] = await Promise.all([
    projectSnapshots(repoDir).then(({ snapshots }) => snapshots),
    ...folders.map(async ({ files }) => yamlSnapshots(repoDir, files)),
  ]);
  return [...inFolders, ...others.flat()];
}

/**
 * The snapshots that read a table, by name: each whose YAML relation the test passes, wherever dbt
 * reads snapshot YAML, and each snapshot block of the older form whose SQL it passes.
 */
export async function snapshotsReading(
  repoDir: string,
  reads: (text: string) => boolean,
): Promise<string[]> {
  const [snapshots, { sql }] = await Promise.all([
    everyYamlSnapshot(repoDir),
    projectSnapshots(repoDir),
  ]);
  const older = (await sqlEntries(repoDir, sql)).filter(({ block }) => reads(block));
  const named = snapshots.filter(({ relation }) => relation !== undefined && reads(relation));
  return [...new Set([...named, ...older].map(({ name }) => name))].toSorted();
}

/** Two relations alike once spaces and the kind of quotes are set aside. */
const sameRelation = (a: string | undefined, b: string): boolean =>
  (a ?? "").replaceAll(/\s/g, "").replaceAll('"', "'") === b.replaceAll(/\s/g, "");

/**
 * The snapshots that watch a raw table, by name: each whose YAML names the table as its relation,
 * and each SQL file of the older form that reads it with source().
 */
export async function snapshotReasons(
  repoDir: string,
  watched: readonly Extract<Watched, { source: string }>[],
): Promise<string[]> {
  if (watched.length === 0) {
    return [];
  }
  const { snapshots, sql } = await projectSnapshots(repoDir);
  const relations = watched.map((each) => relationOf(each).toLowerCase());
  const reads = new Set(watched.map((each) => `${each.source}.${each.table}`.toLowerCase()));
  const names = snapshots
    .filter((each) =>
      relations.some((relation) => sameRelation(each.relation?.toLowerCase(), relation)),
    )
    .map((each) => each.name)
    .toSorted();
  const older = (await fileTexts(repoDir, sql, SQL))
    .filter(({ text }) => readsOf(text).sources.some((each) => reads.has(each.toLowerCase())))
    .map(({ file }) => file)
    .toSorted();
  return [
    ...(names.length
      ? [`These dbt snapshots watch it: ${names.join(", ")}. dbt.remove takes each out first.`]
      : []),
    ...(older.length
      ? [
          `Legacy SQL snapshots read these tables in ${older.join(", ")}. Change those snapshot files first.`,
        ]
      : []),
  ];
}

/** Refuses a draft that changes what a published snapshot keeps its history by. */
function mustKeepHistory(published: ProjectSnapshot, draft: SnapshotDraft): void {
  const changed = [
    ...(published.key === draft.key ? [] : [`its key, ${JSON.stringify(published.key)}`]),
    ...(published.strategy === "check" ? [] : [`its strategy, ${String(published.strategy)}`]),
    ...(sameRelation(published.relation, relationOf(draft.watches))
      ? []
      : [`the table it watches, ${published.relation ?? "unnamed"}`]),
  ];
  if (changed.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${draft.snapshot} is published, and a published snapshot keeps ${changed.join(", ")}: changing that would mix rows that mean different things into one history. Make a new snapshot under another name instead. Only its columns to compare, descriptions, and pii decisions can change.`,
    );
  }
}

/** The watched table's columns with the draft's own in place of or after them. */
function columnsOf(described: readonly WatchedColumn[], draft: SnapshotDraft): WatchedColumn[] {
  const given = new Map((draft.columns ?? []).map((column) => [column.name, column]));
  const named = new Set(described.map(({ name }) => name));
  return [
    ...described.map((column) => ({ ...column, ...given.get(column.name) })),
    ...(draft.columns ?? []).filter(({ name }) => !named.has(name)),
  ];
}

/**
 * The columns with the marks Dipper Connectors publishes: a personal one stays personal, the draft
 * may mark more, and one nothing else decides takes its mark, unless the published snapshot has it
 * as personal. A personal column the draft leaves out is added, so its description is asked for.
 * Throws naming those the draft says aren't personal.
 */
function withPublished(
  columns: readonly WatchedColumn[],
  draft: SnapshotDraft,
  marks: ReadonlyMap<string, boolean>,
  before: readonly WatchedColumn[],
): WatchedColumn[] {
  const personal = (name: string) => marks.get(name.toLowerCase()) === true;
  const unmarked = (draft.columns ?? []).filter(({ name, pii }) => pii === false && personal(name));
  if (unmarked.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Dipper Connectors marks these columns of ${relationOf(draft.watches)} as personal data: ${unmarked.map(({ name }) => name).join(", ")}. A snapshot keeps that mark, so leave pii out for them, or give true.`,
    );
  }
  const kept = new Set(before.flatMap(({ name, pii }) => (pii === true ? [name] : [])));
  const markOf = (name: string) =>
    marks.has(name.toLowerCase()) ? personal(name) || kept.has(name) : undefined;
  const named = new Set(columns.map(({ name }) => name.toLowerCase()));
  const leftOut = [...marks.keys()].filter((name) => personal(name) && !named.has(name));
  return [
    ...columns.map((column) => {
      const pii = personal(column.name) || (column.pii ?? markOf(column.name));
      return pii === undefined ? column : { ...column, pii };
    }),
    ...leftOut.map((name) => ({ name, pii: true })),
  ];
}

/** Each column, once every one has a description and a pii decision. Throws naming the rest. */
function mustBeDescribed(
  columns: readonly WatchedColumn[],
  draft: SnapshotDraft,
): SnapshotColumn[] {
  const missing = columns.filter(
    ({ description, pii }) => description === undefined || pii === undefined,
  );
  if (missing.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The YAML of ${relationOf(draft.watches)} gives these columns no description or no pii decision: ${missing.map(({ name }) => name).join(", ")}. Give each in columns, with its description and pii.`,
    );
  }
  const described = columns.flatMap(({ name, description, pii }) =>
    description === undefined || pii === undefined ? [] : [{ name, description, pii }],
  );
  const names = new Set(described.map(({ name }) => name));
  const unknown = [draft.key, ...draft.checkCols].filter((name) => !names.has(name));
  if (unknown.length > 0) {
    throw new CommandError(
      "invalid_input",
      `The key and the columns to compare must be columns of ${relationOf(draft.watches)}, and these aren't among its described columns: ${[...new Set(unknown)].join(", ")}. Describe each in columns if the table has it.`,
    );
  }
  return described;
}

/** dbt's tests on a column of the snapshot: one current row per key, and a unique version id. */
function testsOf(name: string, key: string): unknown[] | undefined {
  if (name === key) {
    return [{ unique: { config: { where: "dbt_valid_to is null" } } }];
  }
  return name === "dbt_scd_id" ? ["unique"] : undefined;
}

/** The snapshot's entry in a YAML file's snapshots list. */
function entryOf(
  draft: SnapshotDraft,
  columns: readonly SnapshotColumn[],
): Record<string, unknown> {
  return {
    name: draft.snapshot,
    description: draft.description,
    relation: relationOf(draft.watches),
    config: {
      schema: SNAPSHOT_SCHEMA,
      unique_key: draft.key,
      strategy: "check",
      check_cols: draft.checkCols,
      hard_deletes: "ignore",
    },
    columns: [...columns, ...DBT_COLUMNS].map(({ name, description, pii }) => {
      const tests = testsOf(name, draft.key);
      return {
        name,
        description,
        config: { meta: { pii } },
        ...(tests === undefined ? {} : { data_tests: tests }),
      };
    }),
  };
}

/** The node under a key of a YAML map, if there is one. */
const childOf = (node: unknown, key: string): unknown =>
  node instanceof YAMLMap ? node.get(key) : undefined;

/** The entry, with its columns to compare, each column's config, and plain tests on one line. */
function entryNode(doc: Document, draft: SnapshotDraft, columns: readonly SnapshotColumn[]) {
  const node = entryNodeOf(doc, entryOf(draft, columns));
  const compared = childOf(childOf(node, "config"), "check_cols");
  if (compared instanceof YAMLSeq) {
    compared.flow = true;
  }
  return node;
}

/** What a drafted snapshot writes, and whether the project has it already. */
export interface SnapshotFiles {
  readonly files: readonly RepoFile[];
  readonly changes: boolean;
}

/** A published snapshot's file and its text, whether the project writes it in YAML or in SQL. */
export async function publishedSnapshot(
  repoDir: string,
  snapshot: string,
): Promise<{ file: string; text: string } | undefined> {
  const { snapshots, sql } = await projectSnapshots(repoDir);
  const described = snapshots.find(({ name }) => name === snapshot);
  if (described === undefined) {
    const found = (await sqlEntries(repoDir, sql)).find(({ name }) => name === snapshot);
    return found && { file: found.file, text: found.text };
  }
  return { file: described.file, text: (await repoText(repoDir, described.file)) ?? "" };
}

/** YAML commands must never shadow a SQL declaration. */
async function mustBeYaml(repoDir: string, sql: readonly string[], name: string): Promise<void> {
  const found = (await sqlEntries(repoDir, sql)).find((entry) => entry.name === name);
  if (found !== undefined) {
    throw new CommandError(
      "invalid_input",
      `${found.file} writes ${name} in SQL. Use dbt.edit to change its comparison columns. SQL removal is not supported.`,
    );
  }
}

/** Resolve the file from the project. Never accept a path from the caller. */
export async function sqlSnapshot(
  repoDir: string,
  snapshot: string,
): Promise<{ file: string; text: string; base: string }> {
  const { sql } = await projectSnapshots(repoDir);
  const [entries, snapshots] = await Promise.all([
    sqlEntries(repoDir, sql),
    everyYamlSnapshot(repoDir),
  ]);
  const matches = entries.filter((entry) => entry.name === snapshot);
  const [match] = matches;
  if (!match) {
    throw snapshots.some((entry) => entry.name === snapshot)
      ? new CommandError(
          "invalid_input",
          `${snapshot} is a YAML snapshot. Read it with dbt.get, then change it with dbt.draft.`,
        )
      : new CommandError("not_found", `No SQL snapshot named ${snapshot}.`);
  }
  if (
    matches.length !== 1 ||
    snapshots.some((entry) => entry.name === snapshot) ||
    entries.some((entry) => entry.file === match.file && entry.name !== snapshot)
  ) {
    throw new CommandError(
      "invalid_input",
      "The SQL snapshot needs a unique name and a file of its own.",
    );
  }
  return { file: match.file, text: match.text, base: hashOf(match.text) };
}

async function sqlFilesOf(repoDir: string, draft: SqlSnapshot): Promise<SnapshotFiles> {
  const { file, base, snapshot, checkCols } = draft;
  const reader = { name: snapshot, readCommand: "dbt.get" };
  const current = await sqlSnapshot(repoDir, snapshot);
  if (file !== current.file) {
    throw new CommandError(
      "conflict",
      "The SQL snapshot moved. Discard the draft and read it again.",
    );
  }
  const before = await mustStillBe(repoDir, { file, base }, reader);
  const text = withComparisonColumns(before, snapshot, checkCols);
  return { files: [{ file, text }], changes: true };
}

/**
 * The YAML file the draft writes. Throws invalid_input for a column with no description or pii
 * decision, one the draft unmarks that Dipper Connectors marks as personal data, a key or column to
 * compare the watched table doesn't have, or a change to what a published snapshot keeps its
 * history by.
 */
export async function snapshotFilesOf(
  context: Pick<Context, "repoDir" | "sources">,
  draft: StoredSnapshot,
  written?: ReadonlyMap<string, string>,
): Promise<SnapshotFiles> {
  const { repoDir } = context;
  if ("file" in draft) {
    return sqlFilesOf(repoDir, draft);
  }
  const [{ snapshots, folders, sql }, watched] = await Promise.all([
    projectSnapshots(repoDir),
    watchedTable(repoDir, draft.watches),
  ]);
  const marks = await publishedPii(context, watched.table);
  await mustBeYaml(repoDir, sql, draft.snapshot);
  const published = snapshots.find(({ name }) => name === draft.snapshot);
  const merged = columnsOf(watched.columns, draft);
  const columns = mustBeDescribed(
    withPublished(merged, draft, marks, published?.columns ?? []),
    draft,
  );
  if (published !== undefined) {
    mustKeepHistory(published, draft);
  }
  const file = published?.file ?? `${folders[0] ?? "transform/snapshots"}/${draft.snapshot}.yml`;
  const before = written?.get(file) ?? (await repoText(repoDir, file));
  const entry = {
    list: "snapshots" as const,
    name: draft.snapshot,
    node: (doc: Document) => entryNode(doc, draft, columns),
  };
  return {
    files: [{ file, text: withEntry(file, before, entry) }],
    changes: published !== undefined,
  };
}

/** The file removing the snapshot changes: its YAML entry goes, or the whole file with it. */
export async function snapshotRemoval(repoDir: string, name: string): Promise<RepoChange> {
  const { snapshots, sql } = await projectSnapshots(repoDir);
  await mustBeYaml(repoDir, sql, name);
  const published = snapshots.find((each) => each.name === name);
  if (published === undefined) {
    throw new CommandError("not_found", `The dbt project has no snapshot named ${name}.`);
  }
  return entryRemoval(repoDir, published.file, { list: "snapshots", name });
}
