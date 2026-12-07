// File resolution, freshness checks, YAML validation, and splicing for file-based dbt model
// drafts (concept/data-stack.md#changing-dbt-models).
import { readFile } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { parseDocument, YAMLMap, YAMLSeq } from "yaml";
import { hashOf } from "../drafts/text-edit.ts";
import type { Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { martsIn, projectFiles, readMarts } from "../marts/dbt.ts";
import { layerOf, readLayerFolders } from "../marts/layer.ts";
import type { ModelColumn } from "../marts/results.ts";
import { repoText } from "../repo/files.ts";
import type { StoredDbtDraft } from "./draft.ts";
import { isDbtEditDraft, type DbtEditDraft } from "./edit-draft.ts";
import { draftFiles, withEntry, type DraftFiles } from "./files.ts";
import { layerSection } from "./layers.ts";
import { readSql } from "./sql.ts";

/** Published files for a dbt model in the client repo. */
export interface PublishedModelFiles {
  readonly sqlFile: string;
  readonly sql: string;
  readonly yamlFile?: string;
  readonly yaml?: string;
}

/** The exact editable files and published base hashes for a model or an open draft. */
export interface EditableModelFiles {
  readonly sqlFile: string;
  readonly sql: string;
  readonly sqlBase?: string;
  readonly yamlFile?: string;
  readonly yaml?: string;
  readonly yamlBase?: string;
}

/** Reads a published model's SQL file and optional YAML file from the client repo. */
export async function publishedModelFiles(
  repoDir: string,
  model: string,
): Promise<PublishedModelFiles | undefined> {
  const [marts, { files }] = await Promise.all([readMarts(repoDir), projectFiles(repoDir)]);
  const sqlFile = files.find((file) => basename(file) === `${model}.sql`);
  if (sqlFile === undefined) {
    return undefined;
  }
  const described = marts.find(({ name }) => name === model)?.file ?? "";
  const yamlFile = /\.ya?ml$/.test(described) ? described : undefined;
  const [sql, yaml] = await Promise.all([
    readFile(join(repoDir, sqlFile), "utf8"),
    yamlFile === undefined ? undefined : readFile(join(repoDir, yamlFile), "utf8"),
  ]);
  return {
    sqlFile,
    sql,
    ...(yamlFile === undefined || yaml === undefined ? {} : { yamlFile, yaml }),
  };
}

function editDraftEditable(definition: DbtEditDraft): EditableModelFiles {
  const yaml =
    definition.yamlFile === undefined || definition.yaml === undefined
      ? {}
      : { yamlFile: definition.yamlFile, yaml: definition.yaml };
  return {
    sqlFile: definition.sqlFile,
    sql: definition.sql,
    ...(definition.sqlBase === undefined ? {} : { sqlBase: definition.sqlBase }),
    ...yaml,
    ...(definition.yamlBase === undefined ? {} : { yamlBase: definition.yamlBase }),
  };
}

/**
 * The exact editable SQL and YAML text for an open draft, plus the hashes of any published files
 * on main. Structured drafts are rendered standalone (no drafts below) so dbt.get and dbt.edit
 * always operate on identical text.
 */
export async function editableDraftFiles(
  repoDir: string,
  kept: Kept<StoredDbtDraft>,
): Promise<EditableModelFiles> {
  const { definition } = kept;
  if (isDbtEditDraft(definition)) {
    return editDraftEditable(definition);
  }
  const { files } = await draftFiles(repoDir, definition);
  const sqlEntry = files.find(({ file }) => file.endsWith(".sql"));
  if (sqlEntry === undefined) {
    throw new CommandError("invalid_file", `Draft of ${definition.model} has no SQL file.`);
  }
  const yamlEntry = files.find(({ file }) => /\.ya?ml$/.test(file));
  const [pubSql, pubYaml] = await Promise.all([
    repoText(repoDir, sqlEntry.file),
    yamlEntry === undefined ? undefined : repoText(repoDir, yamlEntry.file),
  ]);
  return {
    sqlFile: sqlEntry.file,
    sql: sqlEntry.text,
    ...(pubSql === undefined ? {} : { sqlBase: hashOf(pubSql) }),
    ...(yamlEntry === undefined ? {} : { yamlFile: yamlEntry.file, yaml: yamlEntry.text }),
    ...(pubYaml === undefined ? {} : { yamlBase: hashOf(pubYaml) }),
  };
}

/** Refuses when a file on main has changed or been created since the draft started. */
export async function mustBeFreshFile(
  repoDir: string,
  file: string,
  base: string | undefined,
): Promise<void> {
  const now = await repoText(repoDir, file);
  if (base === undefined) {
    if (now !== undefined) {
      throw new CommandError(
        "conflict",
        `${file} was added on main since this draft started. Read the model again with dbt.get and redo the edit, or discard the draft.`,
      );
    }
    return;
  }
  if (now === undefined || hashOf(now) !== base) {
    throw new CommandError(
      "conflict",
      `${file} changed on main since this draft started. Read the model again with dbt.get and redo the edit, or discard the draft.`,
    );
  }
}

/** Parsed JSON snapshots of every model entry in a YAML file, keyed by model name. */
function modelEntriesOf(text: string): Map<string, string[]> {
  const doc = parseDocument(text);
  const models = doc.get("models");
  const entries = new Map<string, string[]>();
  if (!(models instanceof YAMLSeq)) {
    return entries;
  }
  for (const item of models.items) {
    if (!(item instanceof YAMLMap)) {
      continue;
    }
    const name: unknown = item.get("name");
    if (typeof name === "string") {
      const list = entries.get(name) ?? [];
      list.push(JSON.stringify(item.toJSON()));
      entries.set(name, list);
    }
  }
  return entries;
}

/** Sibling model names whose entries were added, removed, or modified between two YAML texts. */
function changedSiblings(model: string, beforeText: string, nextText: string): string[] {
  const before = modelEntriesOf(beforeText);
  const after = modelEntriesOf(nextText);
  const names = new Set([...before.keys(), ...after.keys()]);
  names.delete(model);
  return [...names]
    .filter((name) => JSON.stringify(before.get(name)) !== JSON.stringify(after.get(name)))
    .sort();
}

/**
 * Validates an edited YAML file with the same SchemaFile parser readMarts uses, ensures the target
 * model's entry remains present, and refuses any change to sibling models in a shared YAML file.
 */
export function validateEditedYaml(
  file: string,
  model: string,
  beforeText: string,
  nextText: string,
): { readonly description: string; readonly columns: readonly ModelColumn[] } {
  let described: ReturnType<typeof martsIn>;
  try {
    described = martsIn(file, nextText);
  } catch (error) {
    if (error instanceof CommandError && error.code === "invalid_file") {
      throw new CommandError("invalid_input", error.message);
    }
    throw error;
  }
  const target = described.find(({ name }) => name === model);
  if (target === undefined) {
    throw new CommandError(
      "invalid_input",
      `The edit would remove or rename ${model} in ${file}. Keep the ${model} entry in the YAML file.`,
    );
  }
  const siblings = changedSiblings(model, beforeText, nextText);
  if (siblings.length > 0) {
    throw new CommandError(
      "invalid_input",
      `This edit changes other models in ${file}: ${siblings.join(", ")}. A draft may change only ${model}; use a separate draft for each model.`,
    );
  }
  return {
    description: target.description ?? model,
    columns: target.columns,
  };
}

/** Splices one model's YAML entry from draftYaml onto baseYaml when two drafts share a file. */
function spliceModelYaml(file: string, model: string, baseYaml: string, draftYaml: string): string {
  const doc = parseDocument(draftYaml);
  const models = doc.get("models");
  const entry: unknown =
    models instanceof YAMLSeq
      ? models.items.find((item) => item instanceof YAMLMap && item.get("name") === model)
      : undefined;
  if (!(entry instanceof YAMLMap)) {
    throw new CommandError("invalid_file", `Draft of ${model} is missing its entry in ${file}.`);
  }
  return withEntry(file, baseYaml, {
    list: "models",
    name: model,
    node: () => entry.clone(),
  });
}

/** Files other drafts written alongside this one already hold, by path. */
type Written = ReadonlyMap<string, string>;

/**
 * What a file-based dbt draft writes. Checks base-file freshness, validates SQL with readSql,
 * splices shared YAML over any lower draft in written, and computes layerSection dynamically.
 */
export async function editDraftFiles(
  repoDir: string,
  draft: DbtEditDraft,
  written: Written = new Map(),
): Promise<DraftFiles> {
  await mustBeFreshFile(repoDir, draft.sqlFile, draft.sqlBase);
  if (draft.yamlFile !== undefined) {
    await mustBeFreshFile(repoDir, draft.yamlFile, draft.yamlBase);
  }
  const read = readSql(draft.sql);
  if ("problems" in read) {
    throw new CommandError("invalid_input", read.problems.join(" "));
  }
  const { folders } = await projectFiles(repoDir);
  const root = folders.find((each) => draft.sqlFile.startsWith(`${each}/`));
  const inFolder =
    root === undefined ? basename(draft.sqlFile) : draft.sqlFile.slice(root.length + 1);
  const path = inFolder.replace(/\.sql$/, "").split("/");
  const [section, layers] = await Promise.all([
    layerSection(repoDir, path, written),
    readLayerFolders(repoDir),
  ]);
  const yamlFile =
    draft.yamlFile !== undefined && draft.yaml !== undefined
      ? [
          {
            file: draft.yamlFile,
            text:
              written.get(draft.yamlFile) === undefined
                ? draft.yaml
                : spliceModelYaml(
                    draft.yamlFile,
                    draft.model,
                    written.get(draft.yamlFile) ?? "",
                    draft.yaml,
                  ),
          },
        ]
      : [];
  return {
    files: [
      { file: draft.sqlFile, text: draft.sql },
      ...yamlFile,
      ...(section === undefined ? [] : [section]),
    ],
    reads: read.reads,
    changes: draft.sqlBase !== undefined,
    mart: layerOf(path.join(sep), layers) === "mart",
    path,
  };
}

/** Extracts the model's parsed columns from a file-based dbt draft's YAML, if any. */
export function columnsOfEditDraft(draft: DbtEditDraft): ModelColumn[] {
  if (draft.yamlFile === undefined || draft.yaml === undefined) {
    return [];
  }
  const target = martsIn(draft.yamlFile, draft.yaml).find(({ name }) => name === draft.model);
  return target === undefined ? [] : [...target.columns];
}
