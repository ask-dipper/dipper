// dbt.get and dbt.edit for a model (concept/data-stack.md#changing-dbt-models): read a dbt model's SQL and
// YAML files (and open draft) and make surgical exact-match replacements stored in the unified
// 'dbt' draft store.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import type { StoredDbtDraft } from "../dbt/draft.ts";
import { IncludedDrafts, type DbtEdit, type DbtEditDraft } from "../dbt/edit-draft.ts";
import {
  editableDraftFiles,
  mustBeFreshFile,
  publishedModelFiles,
  validateEditedYaml,
  type EditableModelFiles,
} from "../dbt/edit-files.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { readSql } from "../dbt/sql.ts";
import { DBT_DRAFTS } from "../dbt/stored.ts";
import { Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { hashOf, mustBeReadVersion, replaced } from "../drafts/text-edit.ts";
import type { Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { saveModelDraft, type DbtDraftOutput } from "./dbt.ts";

const ModelFileView = Type.Object({
  sqlFile: Type.String({ description: "The model's SQL file in the client repo." }),
  sql: Type.String({ description: "The SQL file's text." }),
  yamlFile: Type.Optional(
    Type.String({ description: "The model's YAML file in the client repo, where it has one." }),
  ),
  yaml: Type.Optional(Type.String({ description: "The YAML file's text." })),
});

/** The open draft as dbt.get shows it, without the hashes of the files it started from. */
async function draftView(repoDir: string, kept: Kept<StoredDbtDraft>) {
  const { sqlBase, yamlBase, ...files } = await editableDraftFiles(repoDir, kept);
  return { ...files, version: kept.version, by: kept.by, at: kept.at };
}

export const ModelRead = Type.Object({
  name: Type.String(),
  published: Type.Optional(ModelFileView),
  draft: Type.Optional(
    Type.Object({
      ...ModelFileView.properties,
      include: IncludedDrafts,
      version: Version,
      by: Type.String(),
      at: Type.String(),
    }),
  ),
});

/** dbt.get for a model. */
export async function readModel(
  model: string,
  context: Context,
): Promise<{ result: Static<typeof ModelRead> }> {
  const [published, { version, draft }] = await Promise.all([
    publishedModelFiles(context.repoDir, model),
    storeOf(DBT_DRAFTS.store(context)).get(model),
  ]);
  if (published === undefined && draft === undefined) {
    throw new CommandError(
      "not_found",
      `No dbt model or open draft named ${model} was found in the client repo.`,
    );
  }
  return {
    result: {
      name: model,
      ...(published === undefined ? {} : { published }),
      ...(draft === undefined
        ? {}
        : { draft: await draftView(context.repoDir, { version, ...draft }) }),
    },
  };
}

/** Resolves the starting editable files and checks version conflict for dbt.edit. */
async function startingFiles(
  context: Context,
  model: string,
  version: number | undefined,
): Promise<{ readonly start: EditableModelFiles; readonly expected: number }> {
  const stored = await storeOf(DBT_DRAFTS.store(context)).get(model);
  const expected = mustBeReadVersion(stored, version, { name: model, readCommand: "dbt.get" });
  if (stored.draft !== undefined) {
    const start = await editableDraftFiles(context.repoDir, {
      version: stored.version,
      ...stored.draft,
    });
    return { start, expected };
  }
  const published = await publishedModelFiles(context.repoDir, model);
  if (published === undefined) {
    throw new CommandError(
      "not_found",
      `No dbt model or open draft named ${model} was found. Use dbt.draft to create a new model.`,
    );
  }
  return {
    expected,
    start: {
      ...published,
      sqlBase: hashOf(published.sql),
      ...(published.yaml === undefined ? {} : { yamlBase: hashOf(published.yaml) }),
    },
  };
}

/** Validates edited SQL, adding guidance when the published SQL already had unsupported Jinja. */
function checkEditedSql(beforeSql: string, nextSql: string): void {
  const next = readSql(nextSql);
  if (!("problems" in next)) {
    return;
  }
  const before = readSql(beforeSql);
  const suffix =
    "problems" in before
      ? " The existing SQL already uses unsupported Jinja. Remove it in this edit so dbt.edit can check the model."
      : "";
  throw new CommandError("invalid_input", `${next.problems.join(" ")}${suffix}`);
}

/** Applies optional YAML replacements, refusing if the model has no YAML file. */
function applyYamlReplacements(
  model: string,
  start: EditableModelFiles,
  edits: DbtEdit["yaml"],
): string | undefined {
  if (edits === undefined) {
    return start.yaml;
  }
  if (start.yamlFile === undefined || start.yaml === undefined) {
    throw new CommandError(
      "invalid_input",
      `${model} has no YAML file yet. Use dbt.draft to create its YAML entry.`,
    );
  }
  return replaced(start.yaml, edits, {
    readCommand: "dbt.get",
    target: `yaml (${start.yamlFile})`,
  });
}

/** Applies SQL and YAML replacements and validates the resulting file-based draft. */
function buildEditedDraft(
  model: string,
  start: EditableModelFiles,
  edits: { readonly sql: DbtEdit["sql"]; readonly yaml: DbtEdit["yaml"] },
): DbtEditDraft {
  const nextSql =
    edits.sql === undefined
      ? start.sql
      : replaced(start.sql, edits.sql, {
          readCommand: "dbt.get",
          target: `sql (${start.sqlFile})`,
        });
  const nextYaml = applyYamlReplacements(model, start, edits.yaml);
  checkEditedSql(start.sql, nextSql);
  const hasYaml = start.yamlFile !== undefined && nextYaml !== undefined;
  const description = hasYaml
    ? validateEditedYaml(start.yamlFile, model, start.yaml ?? "", nextYaml).description
    : model;
  return {
    edit: true,
    model,
    description,
    sqlFile: start.sqlFile,
    sql: nextSql,
    ...(start.sqlBase === undefined ? {} : { sqlBase: start.sqlBase }),
    ...(hasYaml ? { yamlFile: start.yamlFile, yaml: nextYaml } : {}),
    ...(start.yamlBase === undefined ? {} : { yamlBase: start.yamlBase }),
  };
}

/** dbt.edit for a model: exact replacements in its SQL and YAML files. */
export async function editModel(
  { name: model, sql, yaml, version, include }: DbtEdit,
  context: Context,
): Promise<{ result: Static<typeof DbtDraftOutput> }> {
  if (
    sql === undefined &&
    yaml === undefined &&
    (include === undefined || version === undefined || version === 0)
  ) {
    throw new CommandError("invalid_input", "Give at least one replacement in sql or yaml.");
  }
  await mustBeFreeName(context, "model", model);
  const { start, expected } = await startingFiles(context, model, version);
  await mustBeFreshFile(context.repoDir, start.sqlFile, start.sqlBase);
  if (start.yamlFile !== undefined) {
    await mustBeFreshFile(context.repoDir, start.yamlFile, start.yamlBase);
  }
  const group = include ?? start.include ?? [];
  const definition = {
    ...buildEditedDraft(model, start, { sql, yaml }),
    ...(group.length > 0 ? { include: group } : {}),
  };
  return saveModelDraft(context, definition, { expected });
}
