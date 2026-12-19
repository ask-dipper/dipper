// The plugins Dipper ships (concept/plugins.md): built-in skills whose reference files read only
// cleaned tables, whose steps name only metrics their own cubes define, and which Acme's folder
// holds exactly as they are fitted for Acme.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { readSql } from "../dbt/sql.ts";
import { commands } from "../registry.ts";
import { onCalendar } from "../test/calendar.ts";
import { BUILT_IN_NAMES, builtInSkills } from "./built-in.ts";
import {
  referenceOf,
  renderCubes,
  renderDbt,
  type Reference,
  type ReferenceTarget,
} from "./reference.ts";

const ACME = new URL("../../../../fixtures/client/", import.meta.url);
const ACME_TARGET: ReferenceTarget = {
  staging: "ref",
  marts: "lake.marts",
  sql: "duckdb",
};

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

const shopifySales = async () => {
  const plugin = await referenceOf("shopify-sales");
  if (plugin === undefined) {
    throw new Error("There is no shopify-sales plugin.");
  }
  return plugin;
};

/** The Shopify sources the plugin's models read, as source.list names them. */
const SHOPIFY_SOURCES = ["shopify_orders", "shopify_products", "shopify_costs"];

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
    expect(names).toContain("shopify-sales");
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

describe("the Shopify sales plugin", () => {
  it("is in Acme's folder exactly as it renders for Acme", async () => {
    const plugin = await shopifySales();
    const files = [...renderCubes(plugin, ACME_TARGET.marts), ...renderDbt(plugin, ACME_TARGET)];
    expect(files.map(({ path }) => path)).toEqual([
      "model/cubes/customers.yml",
      "model/cubes/orders.yml",
      "model/cubes/products.yml",
      "model/cubes/sales.yml",
      "transform/models/marts/shopify_sales/_shopify_sales__models.yml",
      "transform/models/marts/shopify_sales/dim_customers.sql",
      "transform/models/marts/shopify_sales/dim_products.sql",
      "transform/models/marts/shopify_sales/fct_orders.sql",
      "transform/models/marts/shopify_sales/fct_sales.sql",
    ]);
    for (const { path, text } of files) {
      // Acme's cubes also hold the calendar join Dipper writes when a cube with a date is published.
      expect({ path, text: await readFile(new URL(path, ACME), "utf8") }).toEqual({
        path,
        text: onCalendar(path, text),
      });
    }
  });

  it("defines the metrics on Acme's Home, which its steps put there", async () => {
    const config: unknown = parse(await readFile(new URL("dipper.config.yaml", ACME), "utf8"));
    const home = Value.Parse(
      Type.Object({ home: Type.Object({ metrics: Type.Array(Type.String()) }) }),
      config,
    ).home.metrics;
    const skill = (await builtInSkills()).find(({ name }) => name === "shopify-sales");
    expect(membersOf((await shopifySales()).cubes)).toEqual<unknown>(expect.arrayContaining(home));
    for (const metric of home) {
      expect(skill?.instructions).toContain(`\`${metric}\``);
    }
  });

  it("turns on the Shopify sources its models read", async () => {
    const skill = (await builtInSkills()).find(({ name }) => name === "shopify-sales");
    for (const source of SHOPIFY_SOURCES) {
      expect(skill?.instructions).toContain(`\`${source}\``);
    }
  });

  it("renders for a client on Pipelines and Snowflake", async () => {
    const plugin = await shopifySales();
    const files = [
      ...renderCubes(plugin, "DIPPER_BETA.PRODUCTION_MARTS"),
      ...renderDbt(plugin, { staging: "ref", sql: "snowflake" }),
    ];
    const text = (path: string) => files.find((file) => file.path === path)?.text ?? "";
    const orders = text("transform/models/marts/shopify_sales/fct_orders.sql");
    expect(orders).toContain("from {{ ref('stg_shopify_orders__orders') }}");
    expect(orders).toContain("sha2(lower(trim(orders.order_email)))");
    expect(orders).toContain("{{ ref('fct_sales') }}");
    expect(text("transform/models/marts/shopify_sales/_shopify_sales__models.yml")).toContain(
      "input: ref('stg_shopify_orders__agreement_sales')",
    );
    expect(text("model/cubes/orders.yml")).toContain(
      "sql_table: DIPPER_BETA.PRODUCTION_MARTS.fct_orders",
    );
    expect(files.map(({ text: each }) => each).join("\n")).not.toMatch(/'staging'|sha256\(/);
  });
});
