// Builds the snapshot YAML dbt.snapshot.draft writes with real dbt, twice, and sees a change in the
// watched table recorded as a second version of its key: what a check can't show, since it builds
// once (concept/data-stack.md#snapshots). It runs in a dbt project and a DuckDB file of its own, so
// Acme's lake, which Cube holds open, doesn't change. `pnpm test:stack` runs it.
import { describe, expect, it } from "bun:test";
import { snapshotFilesOf } from "../dbt/snapshot-files.ts";
import { dbtProbe } from "../test/dbt-probe.ts";

const MODELS = `models:
  - name: dim_probe
    description: One row per probe item.
    columns:
      - { name: item_id, description: The item., config: { meta: { pii: false } } }
      - { name: category, description: Where the item is shelved., config: { meta: { pii: false } } }
`;

/** The probe's category comes from a dbt var, so each build can change it. */
const PROBE = `select 1 as item_id, '{{ var("category") }}' as category\n`;

const DRAFT = {
  snapshot: "dim_probe_history",
  description: "Each version of the probe item's category.",
  watches: { ref: "dim_probe" },
  key: "item_id",
  checkCols: ["category"],
};

describe("a dbt snapshot as Dipper writes it", () => {
  it("records a change between two builds as a second version, and passes its tests", async () => {
    const probe = await dbtProbe({ "probe.yml": MODELS, "dim_probe.sql": PROBE });
    const { files } = await snapshotFilesOf({ repoDir: probe.repoDir }, DRAFT);
    await probe.write(files);
    await probe.build({ category: "shelf_a" });
    await probe.build({ category: "shelf_b" });

    const read = `import duckdb, json, sys
rows = duckdb.connect(sys.argv[1], read_only=True).sql(
    "select item_id, category, dbt_valid_to is null from main_snapshots.dim_probe_history order by dbt_valid_from"
).fetchall()
print(json.dumps(rows))`;
    expect(await probe.query(read)).toEqual([
      [1, "shelf_a", false],
      [1, "shelf_b", true],
    ]);
  }, 300_000);
});
