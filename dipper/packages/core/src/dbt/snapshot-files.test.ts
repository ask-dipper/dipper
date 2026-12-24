import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { parse } from "yaml";
import { snapshotFilesOf } from "./snapshot-files.ts";

const FILE = "transform/snapshots/customers_history.yml";

const draft = {
  snapshot: "customers_history",
  description: "Each version of a customer.",
  watches: { ref: "dim_customers" },
  key: "id",
  checkCols: ["state", "tier"],
  columns: ["id", "state", "tier"].map((name) => ({
    name,
    description: `The ${name}.`,
    pii: false,
  })),
};

async function repoWith(snapshot?: string): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-snapshot-"));
  await mkdir(join(repoDir, "transform/snapshots"), { recursive: true });
  await mkdir(join(repoDir, "transform/models"), { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
  await writeFile(join(repoDir, "transform/models/dim_customers.sql"), "select 1 as id\n");
  if (snapshot !== undefined) {
    await writeFile(join(repoDir, FILE), snapshot);
  }
  return repoDir;
}

async function written(repoDir: string): Promise<string> {
  const { files } = await snapshotFilesOf({ repoDir }, draft);
  return files[0]?.text ?? "";
}

test("A published snapshot keeps the config and tests the draft has no field for.", async () => {
  const repoDir = await repoWith(`snapshots:
  - name: customers_history
    description: Old words.
    relation: ref('dim_customers')
    config:
      schema: snapshots
      unique_key: id
      strategy: check
      check_cols: [state]
      hard_deletes: new_record
      dbt_valid_to_current: "to_date('9999-12-31')"
      tags: [nightly]
    data_tests: [has_rows]
    columns:
      - name: id
        config: { meta: { pii: true, owner: crm } }
        data_tests:
          - not_null
          - unique: { config: { where: dbt_valid_to is null, severity: warn } }
      - name: state
        tests: [not_null]
`);
  const text: unknown = parse(await written(repoDir));
  expect(text).toMatchObject({
    snapshots: [
      {
        description: "Each version of a customer.",
        config: {
          schema: "snapshots",
          unique_key: "id",
          strategy: "check",
          check_cols: ["state", "tier"],
          hard_deletes: "new_record",
          dbt_valid_to_current: "to_date('9999-12-31')",
          tags: ["nightly"],
        },
        data_tests: ["has_rows"],
        columns: [
          {
            name: "id",
            description: "The id.",
            config: { meta: { pii: false, owner: "crm" } },
            data_tests: [
              "not_null",
              { unique: { config: { where: "dbt_valid_to is null", severity: "warn" } } },
            ],
          },
          { name: "state", data_tests: ["not_null"] },
          { name: "tier" },
          { name: "dbt_scd_id", data_tests: ["unique"] },
          { name: "dbt_updated_at" },
          { name: "dbt_valid_from" },
          { name: "dbt_valid_to" },
        ],
      },
    ],
  });
});

test("Drafting a snapshot Dipper wrote again changes nothing.", async () => {
  const first = await written(await repoWith());
  expect(first).toContain("hard_deletes: ignore");
  expect(await written(await repoWith(first))).toBe(first);
});
