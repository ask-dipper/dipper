// Builds the snapshot YAML dbt.snapshot.draft writes with real dbt, twice, and sees a change in the
// watched table recorded as a second version of its key: what a check can't show, since it builds
// once (concept/data-stack.md#snapshots). It runs in a dbt project and a DuckDB file of its own, so
// Acme's lake, which Cube holds open, doesn't change. `pnpm test:stack` runs it.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "bun:test";
import { snapshotFilesOf } from "../dbt/snapshot-files.ts";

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

/** A client repo with the probe's dbt project under transform/, and DuckDB in a file. */
async function probeRepo(): Promise<{ repoDir: string; database: string }> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-snapshot-"));
  const database = join(repoDir, "probe.duckdb");
  await mkdir(join(repoDir, "transform", "models"), { recursive: true });
  const profile = `probe:\n  target: dev\n  outputs:\n    dev:\n      type: duckdb\n      path: "${database}"\n      threads: 1\n`;
  await Promise.all([
    writeFile(join(repoDir, "transform", "dbt_project.yml"), PROJECT),
    writeFile(join(repoDir, "transform", "profiles.yml"), profile),
    writeFile(join(repoDir, "transform", "models", "probe.yml"), MODELS),
    writeFile(join(repoDir, "transform", "models", "dim_probe.sql"), PROBE),
  ]);
  return { repoDir, database };
}

describe("a dbt snapshot as Dipper writes it", () => {
  it("records a change between two builds as a second version, and passes its tests", async () => {
    const { repoDir, database } = await probeRepo();
    const { files } = await snapshotFilesOf(repoDir, DRAFT);
    for (const { file, text } of files) {
      await mkdir(join(repoDir, file, ".."), { recursive: true });
      await writeFile(join(repoDir, file), text);
    }
    const project = join(repoDir, "transform");
    const build = async (category: string) =>
      uv(
        [
          "dbt",
          "build",
          "--quiet",
          "--project-dir",
          project,
          "--profiles-dir",
          project,
          "--vars",
          JSON.stringify({ category }),
        ],
        project,
      );
    await build("shelf_a");
    await build("shelf_b");

    const read = `import duckdb, json, sys
rows = duckdb.connect(sys.argv[1], read_only=True).sql(
    "select item_id, category, dbt_valid_to is null from main_snapshots.dim_probe_history order by dbt_valid_from"
).fetchall()
print(json.dumps(rows))`;
    const { stdout } = await uv(["python", "-c", read, database], project);
    expect(JSON.parse(stdout)).toEqual([
      [1, "shelf_a", false],
      [1, "shelf_b", true],
    ]);
  }, 300_000);
});
