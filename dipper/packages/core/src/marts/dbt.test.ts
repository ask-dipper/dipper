import { describe, expect, it, vi } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as live from "../repo/live-files.ts";
import { failure } from "../test/command-error.ts";
import { readMartCatalog, readMarts, readRelations, readMartTables } from "./dbt.ts";

const ACME_DIR = resolve(import.meta.dirname, "../../../../fixtures/client");

describe("readMarts source column inheritance", () => {
  it("populates columns for pass-through staging models from declared source YAML", async () => {
    const marts = await readMarts(ACME_DIR);
    const orders = marts.find((mart) => mart.name === "stg_shopify_orders__orders");
    expect(orders).toBeDefined();
    expect(orders?.layer).toBe("staging");
    expect(orders?.columns.length).toBeGreaterThan(0);
    expect(orders?.columns.some((column) => column.name === "order_id")).toBe(true);
  });
});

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

  it("reads the same until a file changes, then reads the change at once", async () => {
    const { repoDir, write, columns } = await project();
    const before = { fct_orders: "id", regions: "code", stg_raw: "a" };
    expect(await columns()).toEqual(before);
    expect(await columns()).toEqual(before);
    expect((await readMartCatalog(repoDir)).feeds.get("stg_raw")?.readBy).toEqual(["fct_orders"]);

    await write("models/marts.yml", files["models/marts.yml"].replace("id", "no"));
    await write("models/sources.yml", files["models/sources.yml"].replace("name: a", "name: b"));
    await write("seeds/seeds.yml", files["seeds/seeds.yml"].replace("code", "zone"));
    await write("models/fct_orders.sql", "select 1");
    expect(await columns()).toEqual({ fct_orders: "no", regions: "zone", stg_raw: "b" });
    expect((await readMartCatalog(repoDir)).feeds.get("stg_raw")?.readBy).toEqual([]);

    await write("dbt_project.yml", "seed-paths: [elsewhere]\n");
    await rm(join(repoDir, "transform/models/stg_raw.sql"));
    expect(await columns()).toEqual({ fct_orders: "no" });
  });

  it("lists the project once for columns and dependencies, including pass-through models", async () => {
    const { repoDir, write } = await project();
    await write("dbt_project.yml", "model-paths: [models, custom]\nseed-paths: [seeds]\n");
    await write("custom/staging/orders.sql", "select * from {{ ref('fct_orders') }}");
    const reads = vi.spyOn(live, "liveFiles");
    const walks = vi.spyOn(live, "namesUnder");
    const { relations, feeds } = await readMartCatalog(repoDir);
    expect(relations.map(({ name }) => name)).toEqual([
      "fct_orders",
      "orders",
      "regions",
      "stg_raw",
    ]);
    expect(relations.find(({ name }) => name === "stg_raw")?.columns[0]?.name).toBe("a");
    expect(feeds.get("fct_orders")).toMatchObject({ models: ["stg_raw"], readBy: ["orders"] });
    expect(feeds.get("stg_raw")?.sources).toEqual(["shop.raw"]);
    const filesRead = reads.mock.calls.flatMap(([, paths]) => paths);
    for (const file of [
      "dbt_project.yml",
      "models/stg_raw.sql",
      `custom/${join("staging", "orders.sql")}`,
    ]) {
      expect(filesRead.filter((path) => path === `transform/${file}`)).toHaveLength(1);
    }
    expect(walks.mock.calls.filter(([, dir]) => dir === "transform/models")).toHaveLength(1);
  });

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

  it("does not open every SQL file just to describe relations", async () => {
    const { repoDir } = await project();
    const reads = vi.spyOn(live, "liveFiles");
    await readRelations(repoDir);
    const sql = reads.mock.calls.flatMap(([, paths]) =>
      paths.filter((name) => name.endsWith(".sql")),
    );
    expect(sql).toEqual(["transform/models/stg_raw.sql"]);
  });

  it("refuses a bad file on every read, until it is fixed", async () => {
    const { repoDir, write, columns } = await project();
    await write("models/marts.yml", "models: {");
    const errors = [
      await failure(readMarts(repoDir)),
      await failure(readMarts(repoDir)),
      await failure(readMartCatalog(repoDir)),
      await failure(readMartTables(repoDir)),
    ];
    for (const { message } of errors) {
      expect(message).toStartWith("transform/models/marts.yml has problems");
    }
    await write("models/marts.yml", files["models/marts.yml"]);
    expect((await columns())["fct_orders"]).toBe("id");
  });
});
