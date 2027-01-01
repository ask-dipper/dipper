// dbt.get and dbt.edit for a snapshot written in SQL, which shares the draft of a YAML one.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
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
import { ofKind } from "./dbt-kind.ts";

const checkCols = SnapshotDraft.properties.checkCols;

export const SnapshotRead = Type.Object({
  name: SnapshotName,
  file: Type.String(),
  text: Type.String(),
  draft: Type.Optional(Type.Object({ version: Version, checkCols })),
});

/** dbt.get for a snapshot written in SQL. */
export async function readSnapshot(
  snapshot: string,
  context: Context,
): Promise<{ result: Static<typeof SnapshotRead> }> {
  const { file, text } = await sqlSnapshot(context.repoDir, snapshot);
  const stored = await storeOf(SNAPSHOT_DRAFTS.store(context)).get(snapshot);
  const draft = stored.draft?.definition;
  return {
    result: {
      name: snapshot,
      file,
      text,
      ...(draft === undefined
        ? {}
        : { draft: { version: stored.version, checkCols: draft.checkCols } }),
    },
  };
}

export const SnapshotEdit = ofKind("dbt.snapshot", SnapshotName, {
  checkCols,
  version: ReadVersion,
});

export const SnapshotEdited = Type.Object({
  name: SnapshotName,
  version: Version,
  rules: Type.Optional(RulesResult),
});

/** dbt.edit for a snapshot written in SQL: the columns it compares. */
export async function editSnapshot(
  { name: snapshot, checkCols: columns, version }: Static<typeof SnapshotEdit>,
  context: Context,
): Promise<{ result: Static<typeof SnapshotEdited> }> {
  await mustBeFreeName(context, "snapshot", snapshot);
  const stored = await storeOf(SNAPSHOT_DRAFTS.store(context)).get(snapshot);
  const expected = mustBeReadVersion(stored, version, {
    name: snapshot,
    readCommand: "dbt.get",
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
  const { files } = await snapshotFilesOf(context, draft);
  const saved = await saveRuled(context, SNAPSHOT_DRAFTS, {
    name: snapshot,
    files,
    draft,
    expected,
  });
  return { result: { name: snapshot, ...saved } };
}
