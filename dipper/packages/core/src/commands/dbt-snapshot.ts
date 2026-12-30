// dbt.snapshot.draft and dbt.snapshot.remove, and a snapshot's kind of the draft.* commands
// (concept/data-stack.md#snapshots). A draft holds one of
// the client's dbt snapshots, new or changed: the YAML that keeps each version of a record in the
// table it watches. It goes the way a model's draft does (dbt.ts): Dipper Connectors' rules check as it is
// saved, and its dbt_check, which builds the whole project, when asked, under the snapshot's name.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { storeOf } from "../drafts/store.ts";
import { CommandError } from "../errors.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { Previewed } from "../dbt/previewed.ts";
import {
  SnapshotDraft,
  SnapshotDraftBody,
  SnapshotName,
  type StoredSnapshot,
} from "../dbt/snapshot.ts";
import { SNAPSHOT_DRAFTS } from "../dbt/stored.ts";
import { snapshotFilesOf, snapshotRemoval } from "../dbt/snapshot-files.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { codeSummaryOf, PREVIEWED, readDraft } from "../drafts/versioned.ts";
import { DBT_CHECKS, dbtCheckOf, saveRuled } from "../dbt/draft-checks.ts";
import { developerKept } from "../loads/draft-checks.ts";
import { previewed } from "../dbt/publish.ts";
import { removableKind, WholeFile } from "./dbt-kind.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import type { DraftStep } from "../drafts/kind.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Named = Type.Object({ snapshot: SnapshotName }, { additionalProperties: false });
const Kept = Type.Object({ ...SnapshotDraftBody.properties, version: Version });

export const dbtSnapshotDraft = defineCommand({
  name: "dbt.snapshot.draft",
  description: `Checks one of the client's YAML snapshots, new or changed, and saves it as that snapshot's draft, replacing the draft it had. A snapshot keeps each version of a record in a table it watches, such as a product's category and price over time, with when a build first saw each version. ${ONLY} Returns the YAML file publishing would write, whether the project has the snapshot already, and the draft's new version. It watches a model, read with ref(), or a declared source table, read with source(); its key is the one column that names a record, and checkCols are the columns to compare: a change in one closes the record's version and opens a new one. Rows that leave the watched table are kept as they were. Every column takes its description and pii decision from the watched table's YAML, and columns gives those for the columns the YAML doesn't describe: a column left without either is refused, naming it. Where source.tables gives a cleaned table's columns a pii mark, that mark is the decision, so columns can leave pii out, or mark more columns, and a column the published snapshot has as personal stays so unless columns says pii false: a personal column left out of columns, or given pii false, is refused, naming it. A published snapshot keeps its key, its strategy, and the table it watches: a draft that changes them is refused, so make a new snapshot under another name; its columns to compare can change. A snapshot can't share a name with a model or a seed. Where Dipper Connectors builds the project (the client repo has client.yaml), Dipper runs Dipper Connectors' rules check on the draft as it saves it, as dbt.draft does: a draft that fails it is saved all the same, and rules.fix says what to change before drafting again. It doesn't build the snapshot: draft.check does.`,
  guidance:
    "Offer a snapshot when someone wants the history of a table over time, such as each product's category or price as it changes. Read the table with mart.get first for its columns, or source.tables for a cleaned table, and ask which column names one record and which columns to watch for changes. Never decide yourself whether a cleaned table's column is personal data: leave pii out where source.tables gives its mark, and ask the person where it gives none.",
  input: Type.Object(
    { ...SnapshotDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({
    snapshot: Type.String(),
    changes: Type.Boolean({
      description: "True when the project has the snapshot, so publishing changes it.",
    }),
    files: Type.Array(WholeFile),
    version: Version,
    rules: Type.Optional(RulesResult),
  }),
  effects: "write",
  // Nothing reads a draft, and the person sees it before it is published, so the in-app agent
  // saves one without asking.
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ version: expected, ...draft }, context) => {
    const { snapshot } = draft;
    // Refused here before Dipper Connectors' rules run; saving checks again under the repo lock.
    await mustBeFreeName(context, "snapshot", snapshot);
    const prior = (await storeOf(SNAPSHOT_DRAFTS.store(context)).get(snapshot)).draft;
    if (prior !== undefined && "file" in prior.definition) {
      throw new CommandError(
        "conflict",
        "A SQL draft already uses this name. Discard it before creating a YAML snapshot.",
      );
    }
    const { files, changes } = await snapshotFilesOf(context, draft);
    const saving = { name: snapshot, files, draft, expected };
    const saved = await saveRuled(context, SNAPSHOT_DRAFTS, saving);
    return { result: { snapshot, changes, files: [...files], ...saved } };
  },
});

const dbtSnapshotKept = developerKept({
  approval: { guidance: PREVIEWED, summary: codeSummaryOf(SNAPSHOT_DRAFTS) },
  drafts: SNAPSHOT_DRAFTS,
  key: "snapshot",
  singular: "dbt snapshot",
  batchable: "dbt",
  Named,
  Kept,
  checking: DBT_CHECKS,
});

/** The file a snapshot's draft writes, as its check builds it and its publish commits it. */
const filesOf = async (context: Context, draft: StoredSnapshot) => snapshotFilesOf(context, draft);

/** What draft.check and draft.check.get run for a dbt snapshot. */
const snapshotCheck = dbtCheckOf(SNAPSHOT_DRAFTS, filesOf, {
  about:
    "A dbt snapshot is built with the project in a scratch namespace of the snapshot's own, which records the snapshot once, and runs its tests: one current row for each key, and a unique id for each version. It can't show a change being recorded, which takes two builds. Draft the snapshot with dbt.snapshot.draft first.",
  reading:
    "A dbt snapshot's check says the same of the snapshot, each model, and each test, and a failed one stops at the same steps.",
});

/** What every snapshot's preview says of when it records, which the person reads before publishing. */
const SNAPSHOT_NOTES = [
  "History starts at the first build after it's published: the snapshot has nothing from before.",
  "A version is dated when a build sees the change, not when someone made it, so a change undone before the next build is never recorded.",
] as const;

/**
 * What draft.preview runs for a dbt snapshot: its YAML file as it is now and as publishing would
 * write it, the latest check and whether it built this version, what reads the snapshot, and
 * notes on when it records. Nothing is saved or built.
 */
const snapshotPreview: DraftStep = {
  output: Type.Object({
    snapshot: Type.String(),
    changes: Type.Boolean({ description: "True when the project has the snapshot already." }),
    ...Previewed.properties,
    notes: Type.Array(Type.String(), {
      description: "When the snapshot records. Tell the person each before publishing.",
    }),
  }),
  run: async ({ name: snapshot }, context) => {
    const { definition, version } = await readDraft(SNAPSHOT_DRAFTS, context, snapshot);
    const { files, changes } = await snapshotFilesOf(context, definition);
    const shown = await previewed(context, { name: snapshot, version, files });
    return { snapshot, changes, ...shown, notes: [...SNAPSHOT_NOTES] };
  },
};

/**
 * A dbt snapshot's drafts, as the draft.* commands take them, and dbt.snapshot.remove.
 * draft.publish publishes only the version named, once Dipper Connectors' check of it passed. It commits
 * the file as the person, removes the draft with its check's branch and scratch build, and starts
 * dbt_build, whose builds then record the snapshot's history.
 */
export const { kind: dbtSnapshotKind, remove: dbtSnapshotRemove } = removableKind({
  kept: { ...dbtSnapshotKept, check: snapshotCheck },
  preview: snapshotPreview,
  publishing: {
    key: "snapshot",
    drafts: SNAPSHOT_DRAFTS,
    noun: "dbt snapshot",
    tag: "dipper/published-dbt-snapshot",
    filesOf,
  },
  removal: {
    name: "dbt.snapshot.remove",
    description: `Removes one of the client's dbt snapshots: its YAML entry, or its whole file when it holds only that one, committed as the person. ${ONLY} Its history exists nowhere else, so Dipper asks the person first, naming when the history starts and how many rows it holds. Refused, naming them, while models read it with ref() or a cube is on it. A snapshot the project writes in SQL is removed only in the client repo. Once it's committed, Dipper starts Dipper Connectors' dbt_model_drop, which deletes the snapshot's table in the warehouse: drop is its run, which run.wait waits for. Where it didn't start, dropProblem says why, and the table stays until a drop of it runs.`,
    Name: SnapshotName,
    files: async (repoDir, name) => [await snapshotRemoval(repoDir, name)],
  },
});
