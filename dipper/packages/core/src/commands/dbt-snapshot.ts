// A snapshot's dbt.draft, and its kind of the draft.* commands
// (concept/data-stack.md#snapshots). A draft holds one of
// the client's dbt snapshots, new or changed: the YAML that keeps each version of a record in the
// table it watches. It goes the way a model's draft does (dbt.ts): Dipper Connectors' rules check as it is
// saved, and its dbt_check, which builds the whole project, when asked, under the snapshot's name.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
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
import { snapshotFilesOf } from "../dbt/snapshot-files.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { codeSummaryOf, PREVIEWED, readDraft } from "../drafts/versioned.ts";
import { DBT_CHECKS, dbtCheckOf, saveRuled } from "../dbt/draft-checks.ts";
import { developerKept, type CheckedKind } from "../loads/draft-checks.ts";
import { previewed, publishStep } from "../dbt/publish.ts";
import { ofKind, WholeFile } from "./dbt-kind.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import type { DraftStep } from "../drafts/kind.ts";

const Named = Type.Object({ snapshot: SnapshotName }, { additionalProperties: false });
const Kept = Type.Object({ ...SnapshotDraftBody.properties, version: Version });

const { snapshot: _snapshot, ...SNAPSHOT_FIELDS } = SnapshotDraft.properties;
export const SnapshotDrafted = ofKind("dbt.snapshot", SnapshotName, {
  ...SNAPSHOT_FIELDS,
  version: ReadVersion,
});

export const SnapshotDraftOutput = Type.Object({
  name: Type.String(),
  changes: Type.Boolean({
    description: "True when the project has the snapshot, so publishing changes it.",
  }),
  files: Type.Array(WholeFile),
  version: Version,
  rules: Type.Optional(RulesResult),
});

/** dbt.draft for a snapshot. */
export async function draftSnapshot(
  { kind, name: snapshot, version: expected, ...fields }: Static<typeof SnapshotDrafted>,
  context: Context,
): Promise<{ result: Static<typeof SnapshotDraftOutput> }> {
  const draft = { snapshot, ...fields };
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
  return { result: { name: snapshot, changes, files: [...files], ...saved } };
}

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
    "A dbt snapshot check records the snapshot once in scratch and runs its tests: one current row for each key, and a unique id for each version. It can't show a change being recorded, which takes two builds. Draft the snapshot with dbt.draft first.",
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
 * A dbt snapshot's drafts, as the draft.* commands take them.
 * draft.publish publishes only the version named, once Dipper Connectors' check of it passed. It commits
 * the file as the person, removes the draft with its check's branch and scratch build, and starts
 * dbt_build, whose builds then record the snapshot's history.
 */
export const dbtSnapshotKind: CheckedKind = {
  ...dbtSnapshotKept,
  check: snapshotCheck,
  preview: snapshotPreview,
  publish: publishStep({
    key: "snapshot",
    drafts: SNAPSHOT_DRAFTS,
    noun: "dbt snapshot",
    tag: "dipper/published-dbt-snapshot",
    filesOf,
  }),
};
