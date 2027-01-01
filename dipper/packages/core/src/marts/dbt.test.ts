import { describe, expect, it, vi } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as live from "../repo/live-files.ts";
import { readRelations, readMartTables } from "./dbt.ts";

describe("a dbt project somebody edits", () => {
  const files = {
    "dbt_project.yml": "name: acme\n",
    "models/marts.yml": "models: [{ name: fct_orders, columns: [{ name: id }] }]\n",
    "models/sources.yml":
      "sources: [{ name: shop, tables: [{ name: raw, columns: [{ name: a }] }] }]\n",
    "models/fct_orders.sql": "select * from {{ ref('stg_raw') }}",
    "models/stg_raw.sql": "select * from {{ source('shop', 'raw') }}",
    "seeds/seeds.yml": "seeds: [{ name: regions, columns: [{ name: code }] }]\n",
  };

  async function project() {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-dbt-"));
    const write = async (file: string, text: string) => {
      const path = join(repoDir, "transform", file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    };
    for (const [file, text] of Object.entries(files)) {
      await write(file, text);
    }
    const columns = async () =>
      Object.fromEntries(
        (await readRelations(repoDir)).map((mart) => [
          mart.name,
          mart.columns.map(({ name }) => name).join(),
        ]),
      );
    return { repoDir, write, columns };
  }

  it("uses one listing for relations and schemas, with SQL over folder and seed settings", async () => {
    const { repoDir, write } = await project();
    await write(
      "dbt_project.yml",
      `name: acme
model-paths: [models, extra]
models:
  acme:
    reports: { +schema: reporting }
`,
    );
    await write("extra/reports/raw_orders.sql", "select 1");
    await write("extra/reports/regions.sql", "{{ config(schema='places') }} select 1");
    await write("seeds/seeds.yml", "seeds: [{ name: regions, config: { schema: seed_data } }]");
    await write(
      "snapshots/orders.yml",
      "snapshots: [{ name: history, config: { schema: archive } }]",
    );
    const reads = vi.spyOn(live, "liveFiles");
    const { marts, schemas } = await readMartTables(repoDir);
    expect(Object.fromEntries(schemas)).toEqual({
      raw_orders: "reporting",
      regions: "places",
      history: "archive",
    });
    expect(marts.filter(({ name }) => name === "regions")).toMatchObject([
      { file: `transform/extra/${join("reports", "regions.sql")}` },
    ]);
    expect(marts.find(({ name }) => name === "history")?.resource).toBe("snapshot");
    const paths = reads.mock.calls.flatMap(([, names]) => names);
    for (const file of [
      "dbt_project.yml",
      "models/stg_raw.sql",
      "seeds/seeds.yml",
      "snapshots/orders.yml",
    ]) {
      expect(paths.filter((path) => path === `transform/${file}`)).toHaveLength(1);
    }
  });
});
