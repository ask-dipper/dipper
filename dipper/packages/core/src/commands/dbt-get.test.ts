// dbt.get reads every kind dbt.draft and dbt.edit change, so a published one can be changed from
// what it says now.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { SeedDraftBody } from "../dbt/seed.ts";
import type { SnapshotDraftBody } from "../dbt/snapshot.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const fake = salesCube();
let context: Context;

const YAML_SNAPSHOT =
  "snapshots:\n  - name: orders_history\n    relation: ref('fct_orders')\n    config: { strategy: check, unique_key: order_id, check_cols: [status] }\n";
const SQL_SNAPSHOT =
  "{% snapshot old_history %}{{ config(strategy='check', unique_key='id', check_cols=['status']) }}select * from {{ ref('fct_orders') }}{% endsnapshot %}\n";
const SEED_YAML =
  "seeds:\n  - name: targets\n    description: Each region's target.\n    columns:\n      - { name: region, data_type: varchar, data_tests: [unique] }\n";

beforeEach(async () => {
  const repoDir = await clientRepo(true);
  const files = {
    "dbt_project.yml": "name: probe\nconfig-version: 2\nprofile: probe\n",
    "snapshots/orders_history.yml": YAML_SNAPSHOT,
    "snapshots/old_history.sql": SQL_SNAPSHOT,
    "seeds/targets.csv": "region,target\nwest,100\neast,250\n",
    "seeds/targets.yml": SEED_YAML,
  };
  await Promise.all(
    ["snapshots", "seeds"].map(async (folder) =>
      mkdir(join(repoDir, "transform", folder), { recursive: true }),
    ),
  );
  await Promise.all(
    Object.entries(files).map(async ([file, text]) =>
      writeFile(join(repoDir, "transform", file), text),
    ),
  );
  context = {
    ...fake.as("omar@acme.com", repoDir),
    draftStores: {
      "dbt.seed": memoryDrafts<SeedDraftBody>(),
      "dbt.snapshot": memoryDrafts<SnapshotDraftBody>(),
    },
  };
});

const get = async (kind: string, name: string) => runCommand("dbt.get", { kind, name }, context);

it("reads a published snapshot's file, in YAML or in SQL", async () => {
  expect(await get("dbt.snapshot", "orders_history")).toMatchObject({
    ok: true,
    result: {
      published: { file: "transform/snapshots/orders_history.yml", text: YAML_SNAPSHOT },
    },
  });
  expect(await get("dbt.snapshot", "old_history")).toMatchObject({
    ok: true,
    result: { published: { file: "transform/snapshots/old_history.sql", text: SQL_SNAPSHOT } },
  });
});

it("reads a published seed's columns and size, and never its rows", async () => {
  const read = await get("dbt.seed", "targets");
  expect(read).toMatchObject({
    ok: true,
    result: {
      published: {
        file: "transform/seeds/targets.csv",
        header: ["region", "target"],
        rows: 2,
        yaml: SEED_YAML,
      },
    },
  });
  expect(JSON.stringify(read)).not.toContain("west");
});

it("says when the project has neither", async () => {
  expect(await get("dbt.snapshot", "nope")).toMatchObject({ error: { code: "not_found" } });
  expect(await get("dbt.seed", "nope")).toMatchObject({ error: { code: "not_found" } });
});

it("sends an edit of a YAML snapshot to dbt.draft", async () => {
  const edit = { kind: "dbt.snapshot", name: "orders_history", checkCols: ["status"] };
  expect(await runCommand("dbt.edit", edit, context)).toMatchObject({
    error: { code: "invalid_input", message: matching(/YAML snapshot.*dbt\.draft/u) },
  });
});
