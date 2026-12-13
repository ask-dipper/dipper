import Type from "typebox";
import { defineCommand } from "../command.ts";
import { SEED_DRAFTS } from "../dbt/stored.ts";
import { saveRuled } from "../dbt/draft-checks.ts";
import { RulesResult } from "../dbt/rules-check.ts";
import { SeedName } from "../dbt/seed.ts";
import { seedBase, publishedDefinition, seedFilesOf, verifySeedBase } from "../dbt/seed-files.ts";
import { RowOp, editSeedRow } from "../dbt/seed-row.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf, isVersion, stale } from "../drafts/store.ts";
import { seesContacts } from "../privacy/mask.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Cells = Type.Record(Type.String(), Type.String());
export const dbtSeedEdit = defineCommand({
  name: "dbt.seed.edit",
  description: `Adds or updates one row in a seed draft without replacing its table. ${ONLY} Update takes exact match cells and replacement values; add takes every cell and, for a seed without a declared key, identity column names. Cell values are CSV strings. Starts from the open draft or the published seed. Returns the draft version and a limited summary of the affected cells. Nothing is published.`,
  guidance:
    "Use this instead of recreating the CSV. Never switch between update and add without asking. Ask for more matching columns if several rows match. Use draft.check, draft.preview and confirmed draft.publish for kind dbt.seed.",
  input: Type.Object(
    { seed: SeedName, op: RowOp, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({
    seed: SeedName,
    before: Type.Optional(Cells),
    after: Cells,
    version: Version,
    rules: Type.Optional(RulesResult),
  }),
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ seed, op, version }, context) => {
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
    return { result: { seed, ...(before && { before }), after, ...saved } };
  },
});
