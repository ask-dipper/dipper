// A model's dbt.draft, and its kind of the draft.* commands
// (concept/data-stack.md#changing-dbt-models). A draft holds one of the client's own dbt models,
// new or changed: its SQL and its YAML. It is shared by developers and Dipper's support account,
// not admins, since a model's SQL can read every staging table. The checks are Dipper Connectors' own:
// Dipper commits the draft beside the repo's history and starts dbt_rules as it saves the draft
// (dbt/rules-check.ts), and dbt_check when asked, which builds it in a scratch namespace and reports
// each model's and test's outcome.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { DbtDraft, KeptModelDraft, ModelName, type StoredDbtDraft } from "../dbt/draft.ts";
import { isDbtEditDraft } from "../dbt/edit-draft.ts";
import { columnsOfEditDraft } from "../dbt/edit-files.ts";
import { DbtModelPreview, WithBelow } from "../dbt/previewed.ts";
import { DBT_DRAFTS } from "../dbt/stored.ts";
import { dbtDraftSummary } from "../dbt/summary.ts";
import { chainFiles } from "../dbt/below.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { PREVIEWED, readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { projectFiles, readMarts } from "../marts/dbt.ts";
import { declaredSources } from "../dbt/source-definitions.ts";
import { DBT_CHECKS, dbtCheckOf, scratchName } from "../dbt/draft-checks.ts";
import { developerKept, type CheckedKind } from "../loads/draft-checks.ts";
import { previewed, publishStep } from "../dbt/publish.ts";
import { ofKind, WholeFile } from "./dbt-kind.ts";
import { runRules, RulesResult } from "../dbt/rules-check.ts";
import type { DraftStep } from "../drafts/kind.ts";

const Named = Type.Object({ model: ModelName }, { additionalProperties: false });

/**
 * Where Dipper Connectors builds the project, its cleaned tables are models of the toolkit's dbt package,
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
    `Dipper Connectors builds this project, and its cleaned tables are models of the toolkit's dbt package, not a source. Read each with ref() instead: ${tables.map((table) => `{{ ref('${table}') }}`).join(", ")}.`,
  );
}

export const DbtDraftOutput = Type.Object({
  name: Type.String(),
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

/** Saves a model's draft and runs Dipper Connectors' rules check on it, whichever way it was written. */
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
  // Saved first: a caller that stops waiting for the check, as Claude does after a minute, keeps the draft.
  const version = await saveDraft(DBT_DRAFTS, context, { definition: draft, ...save });
  const rules = await runRules(context, { model, name: scratchName(model), files });
  return {
    result: {
      name: model,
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

const { model: _model, ...MODEL_FIELDS } = DbtDraft.properties;
export const ModelDrafted = ofKind("dbt", ModelName, { ...MODEL_FIELDS, version: ReadVersion });

/** dbt.draft for a model. */
export async function draftModel(
  { kind, name: model, version: expected, ...fields }: Static<typeof ModelDrafted>,
  context: Context,
): Promise<{ result: Static<typeof DbtDraftOutput> }> {
  const draft = { model, ...fields };
  // Refused here before Dipper Connectors' rules run; saving checks again under the repo lock.
  await mustBeFreeName(context, "model", draft.model);
  const open = await storeOf(DBT_DRAFTS.store(context)).get(draft.model);
  mustNotBeEditDraft(draft.model, open.draft?.definition);
  return saveModelDraft(context, draft, {
    expected,
    checkCurrent: (current) => {
      mustNotBeEditDraft(draft.model, current);
    },
  });
}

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
    "A dbt model's commit holds the model drafts named in dbt.edit's include and all open drafts they and the model read with ref(). Dipper Connectors then parses the project with them, runs its model checks, and checks changed models, downstream models and their tests in scratch. Unchanged inputs come from the last compatible build, except for the first staging or intermediate model, which adds its layer to dbt_project.yml, so the whole project is checked. If it stops, report why. Do not retry with a whole-project build without asking. Draft the model with dbt.draft first.",
  reading:
    "A dbt model's check says whether each model built and each test passed, the rows each model wrote, how many rows broke each failed test, and dbt's message for each that didn't succeed, such as a database error or an enforced contract's mismatched columns. A failed check names the step it stopped at: parse, where dbt couldn't read the project and the reason ends with dbt's error; rules, where Dipper Connectors' model checks refused the draft and problems lists every one at once, each with its rule and node; or build, where a model or test failed. Fix every problem listed before checking again. Quote dbt's message to the developer, name the model, column, or file it names, say what you change in the draft, then fix it and check again. Where the reason names no cause, say which step stopped and that the next step is a developer reading the run's log in Dagster, by the run's id; never only that the log gave no cause.",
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
 * A dbt model's drafts, as the draft.* commands take them. draft.publish publishes
 * only the version named, once Dipper Connectors' check of it passed. It commits the files as the person,
 * removes the draft with its check's branch and scratch build, and starts dbt_build, so the model
 * reaches the tables people read.
 */
export const dbtKind: CheckedKind = {
  ...dbtKept,
  check: dbtChecked,
  preview: dbtPreview,
  publish: publishStep({
    key: "model",
    drafts: DBT_DRAFTS,
    noun: "dbt model",
    tag: "dipper/published-dbt-model",
    filesOf: chainFiles,
    alongside: ({ below }) =>
      below.map(({ kept: { name, version }, clear }) => ({ name, version, clear })),
  }),
};
