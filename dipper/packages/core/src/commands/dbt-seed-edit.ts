import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { SEED_DRAFTS } from "../dbt/stored.ts";
import { saveRuled } from "../dbt/draft-checks.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import { SeedName } from "../dbt/seed.ts";
import { seedBase, publishedDefinition, seedFilesOf, verifySeedBase } from "../dbt/seed-files.ts";
import { RowOp, editSeedRow } from "../dbt/seed-row.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf, isVersion, stale } from "../drafts/store.ts";
import { seesContacts } from "../privacy/mask.ts";
import { ofKind } from "./dbt-kind.ts";

const Cells = Type.Record(Type.String(), Type.String());

export const SeedEdit = ofKind("dbt.seed", SeedName, { op: RowOp, version: ReadVersion });

export const SeedEdited = Type.Object({
  name: SeedName,
  before: Type.Optional(Cells),
  after: Cells,
  version: Version,
  rules: Type.Optional(RulesResult),
});

/** dbt.edit for a seed: one row added or updated, without its whole table. */
export async function editSeed(
  { name: seed, op, version }: Static<typeof SeedEdit>,
  context: Context,
): Promise<{ result: Static<typeof SeedEdited> }> {
  const stored = await storeOf(SEED_DRAFTS.store(context)).get(seed);
  if (version !== undefined && !isVersion(stored, version)) {
    throw stale(seed);
  }
  const base = await seedBase(context.repoDir, seed);
  const original = stored.draft?.definition ?? publishedDefinition(base, seed);
  const rowEdit = original.rowEdit ?? { base: base.hash, keepYaml: stored.draft === undefined };
  verifySeedBase(base.hash, rowEdit.base);
  const { csv, before, after } = editSeedRow(original, op, seesContacts(context.person.scopes));
  const draft = { ...original, csv, rowEdit };
  const { files } = await seedFilesOf(context.repoDir, draft);
  const guarded = {
    ...SEED_DRAFTS,
    beforeSave: async () => {
      await SEED_DRAFTS.beforeSave?.(context, seed);
      verifySeedBase((await seedBase(context.repoDir, seed)).hash, rowEdit.base);
    },
  };
  const saved = await saveRuled(context, guarded, {
    name: seed,
    files,
    draft,
    expected: stored.draft === undefined ? 0 : stored.version,
  });
  return { result: { name: seed, ...(before && { before }), after, ...saved } };
}
