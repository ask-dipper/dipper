import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { contextIn } from "../commands/client-repo.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import type { DbtDraftBody } from "./draft.ts";
import type { SeedDraftBody } from "./seed.ts";
import type { SnapshotDraftBody } from "./snapshot.ts";
import { DBT_DRAFTS, SNAPSHOT_DRAFTS } from "./stored.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";
const NAME = "region_targets";

const MODEL = {
  model: NAME,
  description: "Targets.",
  sql: "select 1 as region",
  columns: [{ name: "region", description: "The region.", type: "varchar", pii: false }],
};

const SNAPSHOT = {
  snapshot: NAME,
  description: "Targets over time.",
  watches: { ref: "fct_refunds" },
  key: "region",
  checkCols: ["target"],
};

const SEED = {
  seed: NAME,
  description: "One region's yearly sales target.",
  csv: "region,target\nnorth,100\n",
  columns: [
    { name: "region", type: "varchar", description: "The sales region.", pii: false },
    { name: "target", type: "integer", description: "The yearly target.", pii: false },
  ],
};

let repoDir: string;
let models: ReturnType<typeof memoryDrafts<DbtDraftBody>>;
let snapshots: ReturnType<typeof memoryDrafts<SnapshotDraftBody>>;
let seeds: ReturnType<typeof memoryDrafts<SeedDraftBody>>;

beforeEach(async () => {
  repoDir = await repoWithMarts();
  models = memoryDrafts<DbtDraftBody>();
  snapshots = memoryDrafts<SnapshotDraftBody>();
  seeds = memoryDrafts<SeedDraftBody>();
});

const context = (): Context => ({
  ...contextIn(repoDir, OMAR, CUBE),
  draftStores: { dbt: models, "dbt.snapshot": snapshots, "dbt.seed": seeds },
});

/** How many of the three kinds hold a draft by the name. */
async function draftsNamed(): Promise<number> {
  const stored = await Promise.all([models.get(NAME), snapshots.get(NAME), seeds.get(NAME)]);
  return stored.filter(({ draft }) => draft !== undefined).length;
}

describe("a dbt name two kinds draft at once", () => {
  it("saves one draft and refuses the other, under the repo lock", async () => {
    const saved = await Promise.allSettled([
      saveDraft(DBT_DRAFTS, context(), { definition: MODEL, expected: 0 }),
      saveDraft(SNAPSHOT_DRAFTS, context(), { definition: SNAPSHOT, expected: 0 }),
    ]);

    expect(saved.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const reasons: unknown[] = [];
    for (const one of saved) {
      if (one.status === "rejected") {
        reasons.push(one.reason);
      }
    }
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatchObject({ code: "invalid_input" });
    expect(String(reasons[0])).toContain("'s draft, and dbt names");
    expect(await draftsNamed()).toBe(1);
  });

  it("saves one of dbt.draft and dbt.seed.draft, and refuses the other", async () => {
    const outcomes = await Promise.all([
      runCommand("dbt.draft", MODEL, context()),
      runCommand("dbt.seed.draft", SEED, context()),
    ]);

    expect(outcomes.filter(({ ok }) => ok)).toHaveLength(1);
    const [refused] = outcomes.filter(({ ok }) => !ok);
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await draftsNamed()).toBe(1);
  });

  it("still discards either of two drafts that already share a name", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    await models.update(NAME, 0, { name: NAME, definition: MODEL, by: OMAR, at });
    await snapshots.update(NAME, 0, { name: NAME, definition: SNAPSHOT, by: OMAR, at });

    const discarded = await runCommand(
      "draft.discard",
      { kind: "dbt.snapshot", name: NAME },
      context(),
    );

    expect(discarded).toMatchObject({ ok: true });
    expect(await draftsNamed()).toBe(1);
  });
});
