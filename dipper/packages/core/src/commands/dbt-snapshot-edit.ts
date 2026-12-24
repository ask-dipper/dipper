// Edits to existing SQL snapshots share the normal dbt.snapshot lifecycle.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { saveRuled } from "../dbt/draft-checks.ts";
import { mustBeFreeName } from "../dbt/names.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import { SnapshotDraft, SnapshotName } from "../dbt/snapshot.ts";
import { snapshotFilesOf, sqlSnapshot } from "../dbt/snapshot-files.ts";
import { SNAPSHOT_DRAFTS } from "../dbt/stored.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { mustBeReadVersion } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const checkCols = SnapshotDraft.properties.checkCols;

export const dbtSnapshotGet = defineCommand({
  name: "dbt.snapshot.get",
  description: `Reads an existing SQL snapshot and its open draft before changing the columns it compares with dbt.snapshot.edit. ${ONLY}`,
  input: Type.Object({ name: SnapshotName }, { additionalProperties: false }),
  output: Type.Object({
    snapshot: SnapshotName,
    file: Type.String(),
    text: Type.String(),
    draft: Type.Optional(Type.Object({ version: Version, checkCols })),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  run: async ({ name: snapshot }, context) => {
    const { file, text } = await sqlSnapshot(context.repoDir, snapshot);
    const stored = await storeOf(SNAPSHOT_DRAFTS.store(context)).get(snapshot);
    const draft = stored.draft?.definition;
    return {
      result: {
        snapshot,
        file,
        text,
        ...(draft === undefined
          ? {}
          : { draft: { version: stored.version, checkCols: draft.checkCols } }),
      },
    };
  },
});

export const dbtSnapshotEdit = defineCommand({
  name: "dbt.snapshot.edit",
  description: `Drafts a replacement list of comparison columns for an existing SQL snapshot in its own file with a literal check_cols list. Read it with dbt.snapshot.get first. Keeps its key, strategy and query. Check, preview and publish as kind dbt.snapshot. ${ONLY}`,
  input: Type.Object(
    { snapshot: SnapshotName, checkCols, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({
    snapshot: SnapshotName,
    version: Version,
    rules: Type.Optional(RulesResult),
  }),
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ snapshot, checkCols: columns, version }, context) => {
    await mustBeFreeName(context, "snapshot", snapshot);
    const stored = await storeOf(SNAPSHOT_DRAFTS.store(context)).get(snapshot);
    const expected = mustBeReadVersion(stored, version, {
      name: snapshot,
      readCommand: "dbt.snapshot.get",
    });
    const prior = stored.draft?.definition;
    if (prior && !("file" in prior)) {
      throw new CommandError("conflict", "A YAML draft already uses this name.");
    }
    const { file, base } = prior ?? (await sqlSnapshot(context.repoDir, snapshot));
    const draft = {
      snapshot,
      file,
      base,
      checkCols: columns,
      description: `Compare ${columns.join(", ")} in ${snapshot}.`,
    };
    const { files } = await snapshotFilesOf(context.repoDir, draft);
    const saved = await saveRuled(context, SNAPSHOT_DRAFTS, {
      name: snapshot,
      files,
      draft,
      expected,
    });
    return { result: { snapshot, ...saved } };
  },
});
