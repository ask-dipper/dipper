import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { SEED_DRAFTS } from "../dbt/stored.ts";
import { saveRuled } from "../dbt/draft-checks.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import { SeedName } from "../dbt/seed.ts";
import {
  seedBase,
  publishedDefinition,
  seedFilesOf,
  seedRead,
  verifySeedBase,
} from "../dbt/seed-files.ts";
import { TableSummary } from "../dbt/seed-change.ts";
import { RowOp, editSeedRow } from "../dbt/seed-row.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf, isVersion, stale } from "../drafts/store.ts";
import { seesContacts } from "../privacy/mask.ts";
import { ofKind, readKind } from "./dbt-kind.ts";

export const SeedRead = Type.Object({
  name: SeedName,
  published: Type.Optional(
    Type.Object({
      file: Type.String({ description: "The CSV file's path in the client repo." }),
      ...Type.Pick(TableSummary, ["header", "rows"]).properties,
      yamlFile: Type.Optional(
        Type.String({ description: "The YAML file that describes it, where it has one." }),
      ),
      yaml: Type.Optional(
        Type.String({ description: "The YAML file's text, with its key and column types." }),
      ),
    }),
  ),
  draft: Type.Optional(Type.Object({ version: Version })),
});

/** dbt.get for a seed: its columns and how many rows it has, never the rows themselves. */
export async function readSeed(
  seed: string,
  context: Context,
): Promise<{ result: Static<typeof SeedRead> }> {
  return readKind(
    { noun: "seed", name: seed },
    [seedRead(context.repoDir, seed), storeOf(SEED_DRAFTS.store(context)).get(seed)],
    (_draft, version) => ({ version }),
  );
}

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
