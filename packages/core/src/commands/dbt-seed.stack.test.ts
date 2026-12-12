// Loads the CSV and YAML dbt.seed.draft writes with real dbt, runs the seed's tests, and has a mart
// read it with ref() (concept/data-stack.md#seeds). It runs in a dbt project and a DuckDB file of
// its own, so Acme's lake, which Cube holds open, doesn't change. `pnpm test:stack` runs it.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "bun:test";
import { editSeedRow } from "../dbt/seed-row.ts";
import { seedFilesOf } from "../dbt/seed-files.ts";

const run = promisify(execFile);

/** dbt and DuckDB from the repo's Python environment. */
const uv = async (args: readonly string[], cwd: string) =>
  run("uv", ["run", "--project", process.cwd(), "--locked", "--group", "acme", ...args], { cwd });

const PROJECT = `name: probe
version: "1.0.0"
config-version: 2
profile: probe
models:
  probe:
    +materialized: table
`;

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

/** A client repo with the probe's dbt project under transform/, and DuckDB in a file. */
async function probeRepo(): Promise<{ repoDir: string; database: string }> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-seed-"));
  const database = join(repoDir, "probe.duckdb");
  await mkdir(join(repoDir, "transform", "models"), { recursive: true });
  const profile = `probe:\n  target: dev\n  outputs:\n    dev:\n      type: duckdb\n      path: "${database}"\n      threads: 1\n`;
  await Promise.all([
    writeFile(join(repoDir, "transform", "dbt_project.yml"), PROJECT),
    writeFile(join(repoDir, "transform", "profiles.yml"), profile),
    writeFile(join(repoDir, "transform", "models", "fct_probe_targets.sql"), MART),
  ]);
  return { repoDir, database };
}

describe("a dbt seed as Dipper writes it", () => {
  it("loads with its column types, passes its tests, and a mart reads it with ref()", async () => {
    const { repoDir, database } = await probeRepo();
    const { csv } = editSeedRow(
      DRAFT,
      { kind: "update", match: { region: "north" }, values: { target: "125.25" } },
      false,
    );
    const { files } = await seedFilesOf(repoDir, { ...DRAFT, csv });
    for (const { file, text } of files) {
      await mkdir(join(repoDir, file, ".."), { recursive: true });
      await writeFile(join(repoDir, file), text);
    }
    const project = join(repoDir, "transform");
    await uv(
      ["dbt", "build", "--quiet", "--project-dir", project, "--profiles-dir", project],
      project,
    );

    const read = `import duckdb, json, sys
db = duckdb.connect(sys.argv[1], read_only=True)
types = db.sql("select column_name, data_type from information_schema.columns where table_schema = 'main_seeds' and table_name = 'probe_targets' order by ordinal_position").fetchall()
rows = db.sql("select region, cast(doubled as varchar) from main.fct_probe_targets order by region").fetchall()
print(json.dumps({"types": types, "rows": rows}))`;
    const { stdout } = await uv(["python", "-c", read, database], project);
    expect(JSON.parse(stdout)).toEqual({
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
