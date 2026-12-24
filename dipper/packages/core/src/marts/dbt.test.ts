import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { failure } from "../test/command-error.ts";
import { readMarts, readRelations } from "./dbt.ts";
import { readFeeds } from "./feeds.ts";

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
    expect((await readFeeds(repoDir)).get("stg_raw")?.readBy).toEqual(["fct_orders"]);

    await write("models/marts.yml", files["models/marts.yml"].replace("id", "no"));
    await write("models/sources.yml", files["models/sources.yml"].replace("name: a", "name: b"));
    await write("seeds/seeds.yml", files["seeds/seeds.yml"].replace("code", "zone"));
    await write("models/fct_orders.sql", "select 1");
    expect(await columns()).toEqual({ fct_orders: "no", regions: "zone", stg_raw: "b" });
    expect((await readFeeds(repoDir)).get("stg_raw")?.readBy).toEqual([]);

    await write("dbt_project.yml", "seed-paths: [elsewhere]\n");
    await rm(join(repoDir, "transform/models/stg_raw.sql"));
    expect(await columns()).toEqual({ fct_orders: "no" });
  });

  it("refuses a bad file on every read, until it is fixed", async () => {
    const { repoDir, write, columns } = await project();
    await write("models/marts.yml", "models: {");
    const errors = [await failure(readMarts(repoDir)), await failure(readMarts(repoDir))];
    for (const { message } of errors) {
      expect(message).toStartWith("transform/models/marts.yml has problems");
    }
    await write("models/marts.yml", files["models/marts.yml"]);
    expect((await columns())["fct_orders"]).toBe("id");
  });
});
