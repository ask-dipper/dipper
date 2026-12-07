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
import { FORBIDDEN_CONFIG_KEYS } from "./jinja.ts";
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

function structuredDraftEditable(
  model: string,
  files: DraftFiles["files"],
  published: PublishedModelFiles | undefined,
): EditableModelFiles {
  const sqlEntry = files.find(({ file }) => file.endsWith(".sql"));
  if (sqlEntry === undefined) {
    throw new CommandError("invalid_file", `Draft of ${model} has no SQL file.`);
  }
  const yamlEntry = files.find(({ file }) => /\.ya?ml$/.test(file));
  const pubSql = published?.sqlFile === sqlEntry.file ? published.sql : undefined;
  const pubYaml =
    yamlEntry !== undefined && published?.yamlFile === yamlEntry.file ? published.yaml : undefined;
  return {
    sqlFile: sqlEntry.file,
    sql: sqlEntry.text,
    ...(pubSql === undefined ? {} : { sqlBase: hashOf(pubSql) }),
    ...(yamlEntry === undefined ? {} : { yamlFile: yamlEntry.file, yaml: yamlEntry.text }),
    ...(pubYaml === undefined ? {} : { yamlBase: hashOf(pubYaml) }),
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
  const published = await publishedModelFiles(repoDir, definition.model);
  const written =
    published?.yamlFile !== undefined && published.yaml !== undefined
      ? new Map([[published.yamlFile, published.yaml]])
      : new Map<string, string>();
  const { files } = await draftFiles(repoDir, definition, written);
  return structuredDraftEditable(definition.model, files, published);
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

/** Finds the models sequence and the target model's YAMLMap entry in a parsed document. */
function findModelMap(
  text: string,
  model: string,
): { readonly models: YAMLSeq; readonly entry: YAMLMap } | undefined {
  const models = parseDocument(text).get("models");
  if (!(models instanceof YAMLSeq)) {
    return undefined;
  }
  const entry = models.items.find(
    (item): item is YAMLMap => item instanceof YAMLMap && item.get("name") === model,
  );
  return entry === undefined ? undefined : { models, entry };
}

/**
 * Forbidden config keys (SQL hooks, sql_header) anywhere in a YAML value, as dbt reads it: at any
 * depth, so a model version's config counts, and with or without dbt's `+` prefix.
 */
function forbiddenKeysIn(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown) => forbiddenKeysIn(item));
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, inner]: [string, unknown]) => [
    ...(FORBIDDEN_CONFIG_KEYS.has(key.toLowerCase().replace(/^\+/, "")) ? [key] : []),
    ...forbiddenKeysIn(inner),
  ]);
}

/**
 * Refuses executable hooks (pre_hook, post_hook, sql_header) in a model's YAML entry. The entry
 * is read with aliases and `<<` merge keys resolved, as dbt's YAML loader resolves them, so a
 * hook can't hide behind an anchor.
 */
function mustHaveNoForbiddenConfig(file: string, model: string, text: string): void {
  const doc = parseDocument(text, { merge: true });
  const models = doc.get("models");
  if (!(models instanceof YAMLSeq)) {
    return;
  }
  const bad = models.items
    .filter((item): item is YAMLMap => item instanceof YAMLMap && item.get("name") === model)
    .flatMap((entry) => forbiddenKeysIn(entry.toJS(doc)));
  if (bad.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${file} sets forbidden config (${[...new Set(bad)].join(", ")}) on ${model}. SQL hooks and sql_header are not allowed in Dipper drafts.`,
    );
  }
}

/** Character span of a model's entry in a YAML file, including its leading `- ` line in block style. */
function modelEntrySpan(
  text: string,
  model: string,
): { readonly start: number; readonly end: number } | undefined {
  const found = findModelMap(text, model);
  const range = found?.entry.range;
  if (found === undefined || range === null || range === undefined) {
    return undefined;
  }
  if (found.models.flow === true) {
    return { start: range[0], end: range[2] };
  }
  let pos = range[0] - 1;
  while (pos > 0 && /\s/.test(text[pos] ?? "")) {
    pos -= 1;
  }
  const anchor = text[pos] === "-" ? pos : range[0];
  const lineStart = text.lastIndexOf("\n", anchor) + 1;
  return { start: lineStart, end: range[2] };
}

/** Refuses YAML edits that touch sibling models or any lines outside the target model's entry. */
function mustOnlyEditTargetModel(
  file: string,
  model: string,
  beforeText: string,
  nextText: string,
): void {
  const siblings = changedSiblings(model, beforeText, nextText);
  if (siblings.length > 0) {
    throw new CommandError(
      "invalid_input",
      `This edit changes other models in ${file}: ${siblings.join(", ")}. A draft may change only ${model}; use a separate draft for each model.`,
    );
  }
  const beforeSpan = modelEntrySpan(beforeText, model);
  const afterSpan = modelEntrySpan(nextText, model);
  if (
    beforeSpan === undefined ||
    afterSpan === undefined ||
    beforeText.slice(0, beforeSpan.start) !== nextText.slice(0, afterSpan.start) ||
    beforeText.slice(beforeSpan.end) !== nextText.slice(afterSpan.end)
  ) {
    throw new CommandError(
      "invalid_input",
      `This edit changes lines outside ${model}'s entry in ${file}. A draft may change only ${model}'s entry.`,
    );
  }
}

/**
 * Validates an edited YAML file with the same SchemaFile parser readMarts uses, ensures the target
 * model's entry remains present, refuses executable hooks, and confines edits to the target entry.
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
  mustOnlyEditTargetModel(file, model, beforeText, nextText);
  mustHaveNoForbiddenConfig(file, model, nextText);
  return {
    description: target.description ?? model,
    columns: target.columns,
  };
}

/** Splices one model's YAML entry from draftYaml onto baseYaml, preserving surrounding formatting. */
function spliceModelYaml(file: string, model: string, baseYaml: string, draftYaml: string): string {
  const baseSpan = modelEntrySpan(baseYaml, model);
  const draftSpan = modelEntrySpan(draftYaml, model);
  if (baseSpan !== undefined && draftSpan !== undefined) {
    return `${baseYaml.slice(0, baseSpan.start)}${draftYaml.slice(draftSpan.start, draftSpan.end)}${baseYaml.slice(baseSpan.end)}`;
  }
  const found = findModelMap(draftYaml, model);
  if (found === undefined) {
    throw new CommandError("invalid_file", `Draft of ${model} is missing its entry in ${file}.`);
  }
  return withEntry(file, baseYaml, {
    list: "models",
    name: model,
    node: () => found.entry.clone(),
  });
}

/** Files other drafts written alongside this one already hold, by path. */
type Written = ReadonlyMap<string, string>;

async function checkEditFreshness(repoDir: string, draft: DbtEditDraft): Promise<void> {
  await mustBeFreshFile(repoDir, draft.sqlFile, draft.sqlBase);
  if (draft.yamlFile !== undefined) {
    await mustBeFreshFile(repoDir, draft.yamlFile, draft.yamlBase);
    if (draft.yaml !== undefined) {
      mustHaveNoForbiddenConfig(draft.yamlFile, draft.model, draft.yaml);
    }
  }
}

/**
 * What a file-based dbt draft writes. Checks base-file freshness, validates SQL with readSql,
 * splices shared YAML over any lower draft in written, and computes layerSection dynamically.
 */
export async function editDraftFiles(
  repoDir: string,
  draft: DbtEditDraft,
  written: Written = new Map(),
): Promise<DraftFiles> {
  await checkEditFreshness(repoDir, draft);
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
