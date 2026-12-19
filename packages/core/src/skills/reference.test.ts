// Any bundled plugin must be portable and define the members its steps use.
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { readSql } from "../dbt/sql.ts";
import { commands } from "../registry.ts";
import { BUILT_IN_NAMES, builtInSkills } from "./built-in.ts";
import { referenceOf, renderCubes, renderDbt, type Reference } from "./reference.ts";

/** What a plugin's models file must say of each model for Pipelines' checks. */
const Declared = Type.Object({
  models: Type.Array(
    Type.Object({
      name: Type.String(),
      config: Type.Object({
        meta: Type.Object({ grain: Type.String(), key: Type.Array(Type.String()) }),
      }),
      columns: Type.Array(
        Type.Object({
          name: Type.String(),
          description: Type.String(),
          data_type: Type.String(),
          config: Type.Object({ meta: Type.Object({ pii: Type.Optional(Type.Boolean()) }) }),
        }),
      ),
    }),
  ),
});

/** The plugins that bring reference files, each with those files. */
async function plugins(): Promise<Reference[]> {
  const found = await Promise.all(BUILT_IN_NAMES.map(referenceOf));
  return found.filter((each) => each !== undefined);
}

/** The members a plugin's cubes define, such as orders.count. */
function membersOf(cubes: readonly { text: string }[]): string[] {
  return cubes.flatMap(({ text }) => {
    const file: unknown = parse(text);
    const found = JSON.stringify(file).matchAll(/"name":"([a-z0-9_]+)"/g);
    const [cube = "", ...names] = [...found].map(([, name = ""]) => name);
    return names.map((name) => `${cube}.${name}`);
  });
}

describe("the plugins Dipper ships", () => {
  it("are all listed as developer builds", async () => {
    const skills = await builtInSkills();
    const names = (await plugins()).map(({ name }) => name);
    expect(names).not.toContain("shopify-sales");
    for (const name of names) {
      expect(skills.find((skill) => skill.name === name)).toMatchObject({
        name,
        audience: "developers",
        builds: true,
      });
    }
  });

  it("each read only cleaned tables, as the staging source", async () => {
    for (const plugin of await plugins()) {
      const models = plugin.dbt.filter(({ path }) => path.endsWith(".sql"));
      expect(models.length).toBeGreaterThan(0);
      for (const { path, text } of models) {
        const read = readSql(text);
        const sources = "reads" in read ? read.reads.sources : [`${path} is not plain SQL`];
        const strays = sources.filter((source) => !/^staging\.stg_[a-z0-9_]+__/.test(source));
        expect({ path, strays }).toEqual({ path, strays: [] });
      }
    }
  });

  it("each write their cubes' SQL in what DuckDB and Snowflake both run", async () => {
    // Cube sends a cube's SQL to the warehouse as written, so a plugin's cubes can't lean on one.
    const onlyOne = [/extract\s*\(\s*epoch/i, /\bepoch\s*\(/i, /::/, /\bstrftime\s*\(/i];
    for (const plugin of await plugins()) {
      for (const { path, text } of plugin.cubes) {
        const found = onlyOne.filter((pattern) => pattern.test(text)).map(String);
        expect({ path, found }).toEqual({ path, found: [] });
      }
    }
  });

  it("each name in their steps only commands and metrics their own cubes define", async () => {
    const known = new Set(commands.map(({ name }) => name));
    for (const plugin of await plugins()) {
      const members = new Set(membersOf(plugin.cubes));
      const skill = (await builtInSkills()).find(({ name }) => name === plugin.name);
      const quoted = [...(skill?.instructions ?? "").matchAll(/`([a-z0-9_]+\.[a-z0-9_.]+)`/g)];
      const strays = quoted
        .map(([, code = ""]) => code)
        .filter((code) => !known.has(code) && !members.has(code));
      expect({ plugin: plugin.name, strays }).toEqual({ plugin: plugin.name, strays: [] });
      expect(plugin.cubes.every(({ text }) => /^\s*sql_table: marts\.[a-z_]+$/m.test(text))).toBe(
        true,
      );
    }
  });

  it("each declare every model's grain and key, and every column's type, meaning, and privacy", async () => {
    for (const plugin of await plugins()) {
      const declared = plugin.dbt.filter(({ path }) => path.endsWith(".yml"));
      const models = declared.flatMap(({ text }) => Value.Parse(Declared, parse(text)).models);
      expect(models.length).toBe(plugin.dbt.length - declared.length);
      for (const model of models) {
        expect(model.config.meta.key.length).toBeGreaterThan(0);
        const bare = model.columns.filter(
          ({ description, config }) => description === "" || config.meta.pii === undefined,
        );
        expect({ model: model.name, bare }).toEqual({ model: model.name, bare: [] });
      }
    }
  });
});

it("fits reference files to the client's staging, warehouse and cube paths", () => {
  const plugin = {
    name: "sample-orders",
    dbt: [
      {
        path: "dbt/orders.sql",
        text: "select sha256(id) from {{ source('staging', 'stg_sample__orders') }}",
      },
    ],
    cubes: [{ path: "cubes/orders.yml", text: "  sql_table: marts.orders" }],
  };
  expect(renderDbt(plugin, { staging: "ref", sql: "snowflake" })).toEqual([
    {
      path: "transform/models/marts/sample_orders/orders.sql",
      text: "select sha2(id) from {{ ref('stg_sample__orders') }}",
    },
  ]);
  expect(renderCubes(plugin, "DB.MARTS")).toEqual([
    {
      path: "model/cubes/orders.yml",
      text: "  sql_table: DB.MARTS.orders",
    },
  ]);
});
