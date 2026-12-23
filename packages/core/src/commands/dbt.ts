// dbt.draft, and a model's kind of the draft.* commands
// (concept/data-stack.md#changing-dbt-models). A draft holds one of the client's own dbt models,
// new or changed: its SQL and its YAML. It is shared by developers and Dipper's support account,
// not admins, since a model's SQL can read every staging table. The checks are Pipelines' own:
// Dipper commits the draft beside the repo's history and starts dbt_rules as it saves the draft
// (dbt/rules-check.ts), and dbt_check when asked, which builds it in a scratch namespace and reports
// each model's and test's outcome.
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { DbtDraft, KeptModelDraft, ModelName, type StoredDbtDraft } from "../dbt/draft.ts";
import { isDbtEditDraft } from "../dbt/edit-draft.ts";
import { columnsOfEditDraft } from "../dbt/edit-files.ts";
import { DbtModelPreview, WithBelow } from "../dbt/previewed.ts";
import { DBT_DRAFTS, SEED_DRAFTS, SNAPSHOT_DRAFTS } from "../dbt/stored.ts";
import { dbtDraftSummary } from "../dbt/summary.ts";
import { chainFiles } from "../dbt/below.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { removalFiles } from "../dbt/remove.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { clearPublished, PREVIEWED, readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { projectFiles, readMarts } from "../marts/dbt.ts";
import { declaredSources } from "../dbt/source-definitions.ts";
import { DBT_CHECKS, dbtCheckOf, scratchName } from "../dbt/draft-checks.ts";
import { developerKept } from "../drafts/checks.ts";
import { previewed } from "../dbt/publish.ts";
import { removableKind, WholeFile } from "./dbt-kind.ts";
import { runRules, RulesResult } from "../dbt/rules-check.ts";
import type { DraftStep } from "../drafts/kind.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Named = Type.Object({ model: ModelName }, { additionalProperties: false });

/**
 * Where Pipelines builds the project, its cleaned tables are models of the toolkit's dbt package,
 * so a draft reads them with ref(). source('staging', ...) reaches them only where the project
 * declares that source itself; elsewhere dbt can't parse the draft.
 */
async function mustReachStaging(context: Context, sources: readonly string[]): Promise<void> {
  const staged = sources.filter((source) => source.startsWith("staging."));
  if (staged.length === 0 || (await readClientYaml(context)) === undefined) {
    return;
  }
  const { files } = await projectFiles(context.repoDir);
  const declared = await declaredSources(context.repoDir, files);
  if (declared.some(({ name }) => name === "staging")) {
    return;
  }
  const tables = staged.map((source) => source.slice("staging.".length));
  throw new CommandError(
    "invalid_input",
    `Pipelines builds this project, and its cleaned tables are models of the toolkit's dbt package, not a source. Read each with ref() instead: ${tables.map((table) => `{{ ref('${table}') }}`).join(", ")}.`,
  );
}

export const DbtDraftOutput = Type.Object({
  model: Type.String(),
  changes: Type.Boolean({
    description: "True when the project has the model, so publishing changes it.",
  }),
  files: Type.Array(WholeFile),
  refs: Type.Array(Type.String(), { description: "The models its SQL reads with ref()." }),
  sources: Type.Array(Type.String(), {
    description: "The sources its SQL reads with source(), each as source.table.",
  }),
  version: Version,
  with: WithBelow,
  rules: Type.Optional(RulesResult),
});

function mustNotBeEditDraft(model: string, current: StoredDbtDraft | undefined): void {
  if (current !== undefined && isDbtEditDraft(current)) {
    throw new CommandError(
      "conflict",
      `The open draft of ${model} is a file edit (dbt.edit). Read it with dbt.get and change it with dbt.edit, or discard it first with draft.discard.`,
    );
  }
}

/** Checks a model's draft with Pipelines' rules and saves it, whichever way it was written. */
export async function saveModelDraft(
  context: Context,
  draft: StoredDbtDraft,
  save: {
    readonly expected: number | undefined;
    readonly checkCurrent?: (current: StoredDbtDraft | undefined) => void;
  },
): Promise<{ result: Static<typeof DbtDraftOutput> }> {
  const { model } = draft;
  const { files, reads, changes, with: below } = await chainFiles(context, draft);
  await mustReachStaging(context, reads.sources);
  const rules = await runRules(context, { model, name: scratchName(model), files });
  const version = await saveDraft(DBT_DRAFTS, context, { definition: draft, ...save });
  return {
    result: {
      model,
      changes,
      files: [...files],
      refs: [...reads.refs],
      sources: [...reads.sources],
      version,
      with: below,
      ...(rules === undefined ? {} : { rules }),
    },
  };
}

export const dbtDraft = defineCommand({
  name: "dbt.draft",
  description: `Checks one of the client's own dbt models, new or changed, and saves it as that model's draft, replacing the draft it had. For an existing model or an open file-based draft, prefer dbt.get and dbt.edit; dbt.draft refuses to overwrite an open dbt.edit draft. It goes with the open drafts of the models it reads with ref(), all the way down: they are checked, previewed, and published with it, so a chain of new models, or a change across models, is drafted from the bottom and published from the top. Returns the files publishing would write, the models and sources its SQL reads, whether the project has the model already, and the draft's new version. ${ONLY} The SQL is one select with safe dbt Jinja: {{ source('source', 'table') }}, {{ ref('model') }} or {{ ref('package', 'model') }}, {{ this }}, {{ config(...) }} without SQL hooks, macros, {% if is_incremental() %} blocks, and {# comments #}. Where Pipelines builds the project (the client repo has client.yaml), a cleaned table is a model of its dbt package, read with {{ ref('stg_<source>__<table>') }}; a load's raw tables with no cleaned table, such as a Google Sheets tab, are read with the source() that source.declare returns once it has declared them. Pipelines sorts models into layers by folder and name, and refuses one that breaks them: a mart (fct_ or dim_, in marts) reads staging, intermediate, and mart models, never a source() directly; a staging model is named stg_<source>__<table>, goes in the folder staging/<source>, and is the only kind that reads a source(); an intermediate model is named int_ and goes in intermediate. So a raw table that source.declare declared needs its own staging model drafted first, and the mart reads that with ref(). The first staging or intermediate model's draft also adds that layer's section to dbt_project.yml, and publishing commits it with the model. Unsafe Jinja builtins (such as run_query, env_var, adapter.*, or config SQL hooks), unsupported {% blocks %}, or a second statement is refused. Every column needs a description, a type, and a pii decision. Where Pipelines builds the project (the client repo has client.yaml), the draft also declares what Pipelines' model checks ask for: on every model, an owner (unless dbt_project.yml sets one for its folder), a grain (the description, unless given), and a key or noKeyReason; on a mart, also identity on each id column, temporal on each timestamp and date, and currency with an exact decimal type on each *_amount. There, as it saves, Dipper runs Pipelines' rules check on the draft, which parses the project and runs those model checks in seconds, beside any load. A draft dbt can't parse, or that breaks any model check, is saved all the same, and rules comes back failed with dbt's error or every problem at once, each in Pipelines' words: fix them all and draft again before draft.check, which would stop at the same place. A model the project has keeps its files, and only its own YAML entry changes. It doesn't build the model: draft.check does.`,
  input: Type.Object(
    { ...DbtDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: DbtDraftOutput,
  effects: "write",
  // Nothing reads a draft, and the person sees it before it is published, so the in-app agent
  // saves one without asking.
  guidance:
    "Before the first draft on a client Pipelines builds, know its layers: a mart never reads source() directly. For a raw table source.declare declared, draft a staging model first, named stg_<source>__<table> with folder staging/<source>, that selects from the source() and renames and casts its columns; then draft the mart on {{ ref('stg_<source>__<table>') }}, and check, preview, and publish the mart, which carries the staging draft with it. For a table-materialized fact or time-series mart, end the final SELECT with ORDER BY on its primary date or timestamp column (and any common filter column after it) so DuckLake writes date-ordered Parquet row groups for fast range queries; skip sorting on small dimension tables and views. Ask the person who owns the tables before the first draft unless a model in the project already takes its owner from dbt_project.yml, and give that owner on every draft. When rules comes back failed, the draft isn't ready: fix everything rules.fix names and draft again, without asking the person, before checking or saying it is done.",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ version: expected, ...draft }, context) => {
    // Refused here before Pipelines' rules run; saving checks again under the repo lock.
    await mustBeFreeName(context, "model", draft.model);
    const open = await storeOf(DBT_DRAFTS.store(context)).get(draft.model);
    mustNotBeEditDraft(draft.model, open.draft?.definition);
    return saveModelDraft(context, draft, {
      expected,
      checkCurrent: (current) => {
        mustNotBeEditDraft(draft.model, current);
      },
    });
  },
});

const dbtKept = developerKept({
  approval: { guidance: PREVIEWED, summary: dbtDraftSummary },
  drafts: DBT_DRAFTS,
  key: "model",
  singular: "dbt model",
  batchable: "dbt",
  Named,
  Kept: KeptModelDraft,
  checking: DBT_CHECKS,
});

/** What draft.check and draft.check.get run for a dbt model, with the open drafts below it. */
const dbtChecked = dbtCheckOf(DBT_DRAFTS, chainFiles, {
  about:
    "A dbt model's commit holds the open drafts below it too, those of the models it reads with ref() all the way down. Pipelines then parses the project with them, runs its model checks, and builds it with every test in a scratch namespace of the model's own, replacing the last check's build. Draft the model with dbt.draft first.",
  reading:
    "A dbt model's check says whether each model built and each test passed, the rows each model wrote, how many rows broke each failed test, and dbt's message for each that didn't succeed, such as a database error or an enforced contract's mismatched columns. A failed check names the step it stopped at: parse, where dbt couldn't read the project and the reason ends with dbt's error; rules, where Pipelines' model checks refused the draft and problems lists every one at once, each with its rule and node; or build, where a model or test failed. Fix every problem listed before checking again. Quote dbt's message to the developer, name the model, column, or file it names, say what you change in the draft, then fix it and check again. Where the reason names no cause, say which step stopped and that the next step is a developer reading the run's log in Dagster, by the run's id; never only that the log gave no cause.",
});

/** The columns the project flags as personal data that the draft no longer does. */
async function unflagged(repoDir: string, draft: StoredDbtDraft): Promise<string[]> {
  const mart = (await readMarts(repoDir)).find(({ name }) => name === draft.model);
  const flagged = mart?.columns.filter(({ pii }) => pii === true).map(({ name }) => name) ?? [];
  if (flagged.length === 0) {
    return [];
  }
  if (isDbtEditDraft(draft)) {
    const kept = new Set(
      columnsOfEditDraft(draft)
        .filter(({ pii }) => pii === true)
        .map(({ name }) => name),
    );
    return flagged.filter((name) => !kept.has(name));
  }
  const flaggedSet = new Set(flagged);
  return draft.columns
    .filter(({ name, pii }) => flaggedSet.has(name) && !pii)
    .map(({ name }) => name);
}

/**
 * What draft.preview runs for a dbt model: each file as it is now and as publishing would write
 * it, the latest check and whether it built this version, what reads the model now, and the
 * columns the draft stops flagging as personal data. Nothing is saved or built.
 */
const dbtPreview: DraftStep = {
  output: DbtModelPreview,
  run: async ({ name: model }, context) => {
    const { repoDir } = context;
    const { definition, version } = await readDraft(DBT_DRAFTS, context, model);
    const { files, changes, with: below, below: kept } = await chainFiles(context, definition);
    const flags = [
      ...(await Promise.all(
        kept.map(async (item) =>
          item.kind === "dbt"
            ? (await unflagged(repoDir, item.kept.definition)).map(
                (column) => `${item.kept.definition.model}.${column}`,
              )
            : [],
        ),
      )),
      await unflagged(repoDir, definition),
    ].flat();
    const shown = await previewed(context, { name: model, version, files });
    const columns = isDbtEditDraft(definition) ? columnsOfEditDraft(definition) : undefined;
    return {
      model,
      changes,
      with: below,
      ...shown,
      unflagged: flags,
      ...(columns === undefined ? {} : { columns }),
    };
  },
};

/**
 * A dbt model's drafts, as the draft.* commands take them, and dbt.remove. draft.publish publishes
 * only the version named, once Pipelines' check of it passed. It commits the files as the person,
 * removes the draft with its check's branch and scratch build, and starts dbt_build, so the model
 * reaches the tables people read.
 */
export const { kind: dbtKind, remove: dbtRemove } = removableKind({
  kept: { ...dbtKept, check: dbtChecked },
  preview: dbtPreview,
  publishing: {
    key: "model",
    drafts: DBT_DRAFTS,
    noun: "dbt model",
    tag: "dipper/published-dbt-model",
    filesOf: chainFiles,
    alongside: (chained) =>
      chained.below.map((item) => ({
        name: item.kept.name,
        version: item.kept.version,
        clear: async (ctx, lock) => {
          if (item.kind === "dbt") {
            return clearPublished(DBT_DRAFTS, ctx, item.kept, lock);
          }
          if (item.kind === "dbt.seed") {
            return clearPublished(SEED_DRAFTS, ctx, item.kept, lock);
          }
          return clearPublished(SNAPSHOT_DRAFTS, ctx, item.kept, lock);
        },
      })),
  },
  removal: {
    name: "dbt.remove",
    description: `Removes one of the client's own dbt models: its SQL file and its YAML entry, committed as the person. ${ONLY} Refused, naming them, while other models read it with ref(), a snapshot watches it, or a cube is on it. Once it's committed, Dipper starts Pipelines' dbt_model_drop, which deletes the model's table in the warehouse, so nothing is left that no model builds: drop is its run, which run.wait waits for. Where it didn't start, dropProblem says why and the table stays. Once the problem is fixed, dbt.cleanup retries the table cleanup without removing the model again.`,
    Name: ModelName,
    files: removalFiles,
  },
});
