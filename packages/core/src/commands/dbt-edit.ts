// dbt.get and dbt.edit (concept/data-stack.md#changing-dbt-models): read a dbt model's SQL and
// YAML files (and open draft) and make surgical exact-match replacements stored in the unified
// 'dbt' draft store.
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { chainFiles } from "../dbt/below.ts";
import { ModelName } from "../dbt/draft.ts";
import { scratchName } from "../dbt/draft-checks.ts";
import { DbtEdit, type DbtEditDraft } from "../dbt/edit-draft.ts";
import {
  editableDraftFiles,
  mustBeFreshFile,
  publishedModelFiles,
  validateEditedYaml,
  type EditableModelFiles,
} from "../dbt/edit-files.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { runRules } from "../dbt/rules-check.ts";
import { readSql } from "../dbt/sql.ts";
import { DBT_DRAFTS } from "../dbt/stored.ts";
import { Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { hashOf, replaced } from "../drafts/text-edit.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { DbtDraftOutput, mustReachStaging } from "./dbt.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Named = Type.Object({ model: ModelName }, { additionalProperties: false });

const ModelFileView = Type.Object({
  sqlFile: Type.String({ description: "The model's SQL file in the client repo." }),
  sql: Type.String({ description: "The SQL file's text." }),
  yamlFile: Type.Optional(
    Type.String({ description: "The model's YAML file in the client repo, where it has one." }),
  ),
  yaml: Type.Optional(Type.String({ description: "The YAML file's text." })),
});

export const dbtGet: Command = defineCommand({
  name: "dbt.get",
  description: `Returns a dbt model's published SQL and YAML files from the client repo (where present), and its open dbt draft when it has one: the exact SQL and YAML text that dbt.edit replaces in, plus the draft's version, author, and timestamp. ${ONLY} Read this before calling dbt.edit.`,
  input: Named,
  output: Type.Object({
    model: Type.String(),
    published: Type.Optional(ModelFileView),
    draft: Type.Optional(
      Type.Object({
        ...ModelFileView.properties,
        version: Version,
        by: Type.String(),
        at: Type.String(),
      }),
    ),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  example: { model: "fct_orders" },
  run: async ({ model }, context) => {
    const [published, stored] = await Promise.all([
      publishedModelFiles(context.repoDir, model),
      storeOf(DBT_DRAFTS.store(context)).get(model),
    ]);
    if (published === undefined && stored.draft === undefined) {
      throw new CommandError(
        "not_found",
        `No dbt model or open draft named ${model} was found in the client repo.`,
      );
    }
    const open =
      stored.draft === undefined
        ? undefined
        : {
            ...(await editableDraftFiles(context.repoDir, {
              version: stored.version,
              ...stored.draft,
            })),
            version: stored.version,
            by: stored.draft.by,
            at: stored.draft.at,
          };
    const draftView =
      open === undefined
        ? undefined
        : {
            sqlFile: open.sqlFile,
            sql: open.sql,
            ...(open.yamlFile === undefined || open.yaml === undefined
              ? {}
              : { yamlFile: open.yamlFile, yaml: open.yaml }),
            version: open.version,
            by: open.by,
            at: open.at,
          };
    return {
      result: {
        model,
        ...(published === undefined ? {} : { published }),
        ...(draftView === undefined ? {} : { draft: draftView }),
      },
    };
  },
});

/** Resolves the starting editable files and checks version conflict for dbt.edit. */
async function startingFiles(
  context: Context,
  model: string,
  version: number | undefined,
): Promise<{ readonly start: EditableModelFiles; readonly expected: number }> {
  const stored = await storeOf(DBT_DRAFTS.store(context)).get(model);
  const expected = stored.draft === undefined ? 0 : stored.version;
  if (version !== (stored.draft && stored.version)) {
    throw new CommandError(
      "conflict",
      stored.draft === undefined
        ? `There is no draft of ${model} at version ${String(version)}. Leave the version out to start one from the published files.`
        : `The draft of ${model} is at version ${String(expected)}. Read it with dbt.get, then name that version, so nobody changes a draft they haven't seen.`,
    );
  }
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
      sqlFile: published.sqlFile,
      sql: published.sql,
      sqlBase: hashOf(published.sql),
      ...(published.yamlFile === undefined || published.yaml === undefined
        ? {}
        : {
            yamlFile: published.yamlFile,
            yaml: published.yaml,
            yamlBase: hashOf(published.yaml),
          }),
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
      ? " The existing SQL already uses unsupported Jinja: remove it in this edit, or change the file directly in the client repo."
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

export const dbtEdit: Command = defineCommand({
  name: "dbt.edit",
  description: `Changes an existing dbt model (or tweaks an open dbt draft) by applying exact-match old -> new replacements to its SQL and/or YAML files, saving into the model's shared 'dbt' draft. ${ONLY} Read the files first with dbt.get. SQL replacements apply before YAML ones; any failed replacement leaves the draft unchanged. Preserves comments, formatting, and YAML keys Dipper has no field for, while refusing edits to other models in a shared YAML file. Runs Pipelines' dbt_rules check on save and chains with open drafts read via ref(). Use dbt.draft to create a brand-new model or add a YAML file to a bare model. Check with draft.check, preview with draft.preview, and publish with draft.publish (kind 'dbt').`,
  input: DbtEdit,
  output: DbtDraftOutput,
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ model, sql, yaml, version }, context) => {
    if (sql === undefined && yaml === undefined) {
      throw new CommandError("invalid_input", "Give at least one replacement in sql or yaml.");
    }
    await mustBeFreeName(context, "model", model);
    const { start, expected } = await startingFiles(context, model, version);
    await mustBeFreshFile(context.repoDir, start.sqlFile, start.sqlBase);
    if (start.yamlFile !== undefined) {
      await mustBeFreshFile(context.repoDir, start.yamlFile, start.yamlBase);
    }
    const definition = buildEditedDraft(model, start, { sql, yaml });
    const { files, reads, changes, with: below } = await chainFiles(context, definition);
    await mustReachStaging(context, reads.sources);
    const rules = await runRules(context, { model, name: scratchName(model), files });
    const saved = await saveDraft(DBT_DRAFTS, context, { definition, expected });
    return {
      result: {
        model,
        changes,
        files: [...files],
        refs: [...reads.refs],
        sources: [...reads.sources],
        version: saved,
        with: below,
        ...(rules === undefined ? {} : { rules }),
      },
    };
  },
});
