// Loads the CSV and YAML dbt.seed.draft writes with real dbt, runs the seed's tests, and has a mart
// read it with ref() (concept/data-stack.md#seeds). It runs in a dbt project and a DuckDB file of
// its own, so Acme's lake, which Cube holds open, doesn't change. `pnpm test:stack` runs it.
import { describe, expect, it } from "bun:test";
import { editSeedRow } from "../dbt/seed-row.ts";
import { seedFilesOf } from "../dbt/seed-files.ts";
import { dbtProbe } from "../test/dbt-probe.ts";

/** A mart that reads the seed with ref(). */
const MART = `select region, target * 2 as doubled from {{ ref('probe_targets') }}\n`;

const DRAFT = {
  seed: "probe_targets",
  description: "One made-up region's target.",
  csv: 'region,target,opened_on\r\nnorth,100.50,2024-01-02\r\n"south, east",250,2024-03-04\r\n',
  columns: [
    { name: "region", type: "varchar", description: "The region.", pii: false },
    { name: "target", type: "decimal(12,2)", description: "Its target.", pii: false },
    { name: "opened_on", type: "date", description: "When it opened.", pii: false },
  ],
  key: ["region"],
};

describe("a dbt seed as Dipper writes it", () => {
  it("loads with its column types, passes its tests, and a mart reads it with ref()", async () => {
    const probe = await dbtProbe({ "fct_probe_targets.sql": MART });
    const { csv } = editSeedRow(
      DRAFT,
      { kind: "update", match: { region: "north" }, values: { target: "125.25" } },
      false,
    );
    const { files } = await seedFilesOf(probe.repoDir, { ...DRAFT, csv });
    await probe.write(files);
    await probe.build();

    const read = `import duckdb, json, sys
db = duckdb.connect(sys.argv[1], read_only=True)
types = db.sql("select column_name, data_type from information_schema.columns where table_schema = 'main_seeds' and table_name = 'probe_targets' order by ordinal_position").fetchall()
rows = db.sql("select region, cast(doubled as varchar) from main.fct_probe_targets order by region").fetchall()
print(json.dumps({"types": types, "rows": rows}))`;
    expect(await probe.query(read)).toEqual({
      types: [
        ["region", "VARCHAR"],
        ["target", "DECIMAL(12,2)"],
        ["opened_on", "DATE"],
      ],
      rows: [
        ["north", "250.50"],
        ["south, east", "500.00"],
      ],
    });
  }, 300_000);
});
