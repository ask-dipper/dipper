// mart.list and mart.get over a copy of Acme's dbt project and over made-up ones.
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeAll, describe, expect, it } from "bun:test";
import { fakeCube } from "../test/fake-cube.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, failed, fixtureRepo, supportContext } from "./client-repo.ts";

const Marts = Type.Object({
  ok: Type.Literal(true),
  result: Type.Array(
    Type.Object({
      name: Type.String(),
      file: Type.String(),
      description: Type.Optional(Type.String()),
      columns: Type.Integer(),
      cubes: Type.Array(Type.String()),
    }),
  ),
});

const OneMart = Type.Object({
  ok: Type.Literal(true),
  result: Type.Object({
    description: Type.Optional(Type.String()),
    columns: Type.Array(Type.Object({ name: Type.String() }, { additionalProperties: true })),
    cubes: Type.Array(Type.String()),
  }),
});

/** A client repo whose dbt project has these files under transform/. */
async function repoWithDbt(files: Record<string, string>): Promise<string> {
  const repoDir = await clientRepo(false);
  for (const [file, text] of Object.entries(files)) {
    const path = join(repoDir, "transform", file);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, text);
  }
  return repoDir;
}

/** A model whose SQL reads nothing and that no model reads, or that has no SQL file. */
const FED_BY_NOTHING = { models: [], sources: [], readBy: [] };

const cube = fakeCube();
const asOmar = (repoDir: string) => cube.as("omar@acme.com", repoDir);

describe("the marts of Acme", () => {
  let acme: string;

  beforeAll(async () => {
    acme = await fixtureRepo();
  });

  it("lists each mart with its file and how many columns it has, by name", async () => {
    const answer = Value.Parse(Marts, await runCommand("mart.list", {}, asOmar(acme)));
    const names = answer.result.map(({ name }) => name);
    expect(names.filter((name) => !name.startsWith("stg_"))).toEqual([
      "dim_customers",
      "dim_product_pages",
      "dim_products",
      "fct_blended_daily",
      "fct_google_search_daily",
      "fct_inventory_snapshot",
      "fct_landing_pages",
      "fct_loop_returns",
      "fct_meta_placements_daily",
      "fct_orders",
      "fct_paid_ads_daily",
      "fct_sales",
      "fct_sessions",
    ]);
    expect(names.filter((name) => name.startsWith("stg_"))).toHaveLength(106);
    expect(answer.result[0]).toMatchObject({
      file: "transform/models/marts/shopify_sales/_shopify_sales__models.yml",
      columns: 9,
    });
  });

  it("says what the tests know of each column: its key, and the mart it points to", async () => {
    const answer = await runCommand("mart.get", { mart: "fct_sales" }, asOmar(acme));
    const sales = Value.Parse(OneMart, answer).result;
    expect(sales.description).toMatch(/^One row per sale or refund line/);
    expect(sales.cubes).toEqual(["margins", "sales"]);
    const shown = ["shopify_sale_id", "shopify_order_id", "variant_title"];
    expect(sales.columns.filter(({ name }) => shown.includes(name))).toMatchObject([
      { name: "shopify_sale_id", unique: true, notNull: true },
      {
        name: "shopify_order_id",
        unique: false,
        notNull: true,
        references: { mart: "fct_orders", column: "shopify_order_id" },
      },
      {
        name: "variant_title",
        description: "The variant's name when the line sold, such as M.",
        type: "varchar",
        unique: false,
        notNull: false,
      },
    ]);
  });

  it("names the cubes already on a mart", async () => {
    const answer = Value.Parse(Marts, await runCommand("mart.list", {}, asOmar(acme)));
    const cubesOn = Object.fromEntries(answer.result.map(({ name, cubes }) => [name, cubes]));
    expect(cubesOn).toMatchObject({
      fct_orders: ["orders"],
      fct_sales: ["margins", "sales"],
      dim_product_pages: ["landing_pages"],
    });
  });

  it("says what feeds a mart and which models read it", async () => {
    const answer = await runCommand("mart.get", { mart: "fct_orders" }, asOmar(acme));
    expect(answer).toMatchObject({
      result: {
        dbtRef: "{{ ref('fct_orders') }}",
        models: ["fct_sales", "stg_shopify_orders__orders"],
        sources: [],
        readBy: ["dim_customers", "fct_blended_daily", "fct_loop_returns"],
      },
    });
    const listed = Value.Parse(Marts, await runCommand("mart.list", {}, asOmar(acme)));
    expect(listed.result.find(({ name }) => name === "fct_sales")).toMatchObject({
      models: [
        "stg_shopify_costs__sale_costs",
        "stg_shopify_orders__agreement_sales",
        "stg_shopify_orders__agreements",
        "stg_shopify_orders__order_lines",
        "stg_shopify_orders__orders",
      ],
      sources: [],
    });
  });

  it("lists only the marts whose name, description, or columns hold the search word", async () => {
    const named = async (search: string) => {
      const answer = Value.Parse(Marts, await runCommand("mart.list", { search }, asOmar(acme)));
      return answer.result.map(({ name }) => name);
    };
    expect(
      await named("Product").then((rows) => rows.filter((name) => !name.startsWith("stg_"))),
    ).toEqual([
      "dim_product_pages",
      "dim_products",
      "fct_inventory_snapshot",
      "fct_landing_pages",
      "fct_sales",
    ]);
    expect(await named("customer_order_num")).toEqual(["fct_orders"]);
    expect(await named("  ")).toHaveLength(119);
    expect(await named("no such thing")).toEqual([]);
  });

  it("says where to look when no mart has the name", async () => {
    expect(await runCommand("mart.get", { mart: "fct_refunds" }, asOmar(acme))).toEqual(
      failed(
        "not_found",
        "The dbt project has no mart named fct_refunds. See the marts with mart.list.",
      ),
    );
  });
});

describe("the marts of other dbt projects", () => {
  it("lists each reader once, including readers outside a mart search", async () => {
    const repoDir = await repoWithDbt({
      "dbt_project.yml": "name: acme\n",
      "models/base.sql": "select * from {{ source('store', 'orders') }}",
      "models/zebra.sql":
        "select * from {{ ref('base') }} join {{ ref('shop', 'base') }} using (id)",
      "models/alpha.sql": "select * from {{ ref('base') }}",
      "models/unrelated.sql": "-- {{ ref('base') }}\nselect 1",
    });
    expect(await runCommand("mart.list", { search: "base" }, asOmar(repoDir))).toMatchObject({
      result: [{ name: "base", models: [], sources: ["store.orders"], readBy: ["alpha", "zebra"] }],
    });
  });

  it("reads the older test spellings, a column's type, and the project's own model folders", async () => {
    const repoDir = await repoWithDbt({
      "dbt_project.yml": "name: acme\nmodel-paths: [marts]\n",
      "marts/schema.yaml": `models:
  - name: fct_refunds
    columns:
      - name: refund_id
        data_type: bigint
        tests: [unique, not_null]
      - name: order_id
        tests:
          - relationships: { to: "ref('fct_orders')", field: order_id }
      - name: shop
        data_tests:
          - relationships: { to: "source('shopify', 'shops')", field: id }
`,
      "models/ignored.yml": "models:\n  - name: not_in_the_model_paths\n",
    });
    expect(await runCommand("mart.list", {}, asOmar(repoDir))).toEqual({
      ok: true,
      result: [
        {
          name: "fct_refunds",
          file: "transform/marts/schema.yaml",
          layer: "mart",
          columns: 3,
          cubes: [],
          ...FED_BY_NOTHING,
        },
      ],
    });
    expect(await runCommand("mart.get", { mart: "fct_refunds" }, asOmar(repoDir))).toEqual({
      ok: true,
      result: {
        name: "fct_refunds",
        dbtRef: "{{ ref('fct_refunds') }}",
        file: "transform/marts/schema.yaml",
        layer: "mart",
        columns: [
          { name: "refund_id", type: "bigint", unique: true, notNull: true },
          {
            name: "order_id",
            unique: false,
            notNull: false,
            references: { mart: "fct_orders", column: "order_id" },
          },
          { name: "shop", unique: false, notNull: false },
        ],
        cubes: [],
        ...FED_BY_NOTHING,
      },
    });
  });

  it("lists seeds and snapshots beside the models, and a key dbt tests together", async () => {
    const repoDir = await repoWithDbt({
      "dbt_project.yml": "name: acme\n",
      "models/marts/marts.yml": `models:
  - name: rpt_sales_days
    data_tests:
      - unique_combination: { arguments: { columns: [day, market] } }
    columns:
      - { name: day, data_tests: [not_null] }
      - { name: market, data_tests: [not_null] }
`,
      "seeds/targets.yml": `seeds:
  - name: regional_targets
    description: Each region's target.
    config: { schema: seeds }
    columns:
      - { name: region, data_tests: [unique, not_null] }
`,
      "snapshots/prices.yml": `snapshots:
  - name: product_prices
    relation: ref('dim_products')
    config: { schema: snapshots }
    columns:
      - { name: dbt_scd_id, data_tests: [unique, not_null] }
`,
    });
    const listed = await runCommand("mart.list", {}, asOmar(repoDir));
    expect(listed).toMatchObject({
      ok: true,
      result: [
        { name: "product_prices", file: "transform/snapshots/prices.yml", resource: "snapshot" },
        {
          name: "regional_targets",
          file: "transform/seeds/targets.yml",
          resource: "seed",
          description: "Each region's target.",
          columns: 1,
        },
        { name: "rpt_sales_days", layer: "mart" },
      ],
    });
    expect(JSON.stringify(listed)).not.toContain("uniqueTogether");
    expect(await runCommand("mart.get", { mart: "rpt_sales_days" }, asOmar(repoDir))).toMatchObject(
      { ok: true, result: { uniqueTogether: [["day", "market"]] } },
    );
  });

  it("lists a model no YAML describes, with no columns", async () => {
    const repoDir = await repoWithDbt({
      "models/marts/fct_returns.sql": "select 1 as return_id\n",
      "models/marts/marts.yml":
        "models:\n  - name: fct_orders\n    columns: [{ name: order_id }]\n",
    });
    expect(await runCommand("mart.list", {}, asOmar(repoDir))).toEqual({
      ok: true,
      result: [
        {
          name: "fct_orders",
          file: "transform/models/marts/marts.yml",
          layer: "mart",
          columns: 1,
          cubes: [],
          ...FED_BY_NOTHING,
        },
        {
          name: "fct_returns",
          file: "transform/models/marts/fct_returns.sql",
          layer: "mart",
          columns: 0,
          cubes: [],
          ...FED_BY_NOTHING,
        },
      ],
    });
  });

  it("says each model's layer, from where its SQL sits or else its name", async () => {
    const repoDir = await repoWithDbt({
      "models/staging/shopify/stg_shopify__orders.sql": "select 1 as order_id\n",
      "models/staging/shopify/_shopify__models.yml":
        "models:\n  - name: stg_shopify__orders\n  - name: int_order_lines\n",
      "models/intermediate/int_order_lines.sql": "select 1 as line_id\n",
      "models/marts/fct_orders.sql": "select 1 as order_id\n",
      "models/stg_loose.sql": "select 1 as id\n",
      "models/reporting/orders_by_day.sql": "select 1 as day\n",
    });
    const answer = Value.Parse(
      Type.Object({
        result: Type.Array(Type.Object({ name: Type.String(), layer: Type.String() })),
      }),
      await runCommand("mart.list", {}, asOmar(repoDir)),
    );
    expect(answer.result.map(({ name, layer }) => [name, layer])).toEqual([
      ["fct_orders", "mart"],
      ["int_order_lines", "intermediate"],
      ["orders_by_day", "mart"],
      ["stg_loose", "staging"],
      ["stg_shopify__orders", "staging"],
    ]);
  });

  it("says which file it can't read", async () => {
    const repoDir = await repoWithDbt({ "models/marts.yml": "models: fct_orders\n" });
    expect(await runCommand("mart.list", {}, asOmar(repoDir))).toEqual(
      failed(
        "invalid_file",
        "transform/models/marts.yml has problems, so Dipper can't read the marts: /models must be array",
      ),
    );
  });

  it("says so when the repo has no dbt project", async () => {
    const repoDir = await clientRepo(false);
    expect(await runCommand("mart.list", {}, asOmar(repoDir))).toEqual(
      failed(
        "not_found",
        "This client repo has no dbt project in transform, so Dipper can't list its marts.",
      ),
    );
  });
});

describe("who may read the marts", () => {
  it("is developers and Dipper's support account", async () => {
    const repoDir = await repoWithDbt({ "models/marts.yml": "models: [{ name: fct_orders }]\n" });
    const orders = {
      name: "fct_orders",
      file: "transform/models/marts.yml",
      layer: "mart",
      cubes: [],
      ...FED_BY_NOTHING,
    };
    const allowed = [supportContext(repoDir, cube.cube), cube.as("omar@acme.com", repoDir)];
    for (const context of allowed) {
      expect(await runCommand("mart.list", {}, context)).toEqual({
        ok: true,
        result: [{ ...orders, columns: 0 }],
      });
      expect(await runCommand("mart.get", { mart: "fct_orders" }, context)).toEqual({
        ok: true,
        result: { ...orders, dbtRef: "{{ ref('fct_orders') }}", columns: [] },
      });
    }
    for (const email of ["li@acme.com", "sam@acme.com", "nia@acme.com"]) {
      for (const [command, input] of [
        ["mart.list", {}],
        ["mart.get", { mart: "fct_orders" }],
      ] as const) {
        expect(await runCommand(command, input, cube.as(email, repoDir))).toEqual(
          failed(
            "forbidden",
            `${command} needs the developer role or higher, or Dipper's support account.`,
          ),
        );
      }
    }
  });
});

describe("mart.sql", () => {
  it("returns the dbt source unchanged for a mart and a staging model", async () => {
    const mart = "-- Keep the dbt source\nselect * from {{ ref('stg_shipments') }}\n";
    const staging = "select * from {{ source('shipping', 'shipments') }}\n";
    const repoDir = await repoWithDbt({
      "models/marts/fct_shipments.sql": mart,
      "models/staging/stg_shipments.sql": staging,
    });
    for (const [name, file, sql] of [
      ["fct_shipments", "transform/models/marts/fct_shipments.sql", mart],
      ["stg_shipments", "transform/models/staging/stg_shipments.sql", staging],
    ]) {
      expect(await runCommand("mart.sql", { mart: name }, asOmar(repoDir))).toEqual({
        ok: true,
        result: { file, sql },
      });
    }
  });

  it("is offered to the in-app agent, so it reads a model before drafting a change to it", async () => {
    const repoDir = await repoWithDbt({ "models/fct_shipments.sql": "select 1\n" });
    const chat = runCommand(
      "mart.sql",
      { mart: "fct_shipments" },
      { ...asOmar(repoDir), surface: { name: "chat" } },
    );
    expect(await chat).toEqual({
      ok: true,
      result: { file: "transform/models/fct_shipments.sql", sql: "select 1\n" },
    });
  });

  it("does not follow a link instead of a model file", async () => {
    const repoDir = await repoWithDbt({ "models/fct_shipments.sql": "select 1" });
    await symlink("fct_shipments.sql", join(repoDir, "transform/models/linked.sql"));
    expect(await runCommand("mart.sql", { mart: "linked" }, asOmar(repoDir))).toEqual({
      ok: true,
      result: null,
    });
  });

  it("returns no SQL for a model with no source file and refuses non-developers", async () => {
    const repoDir = await repoWithDbt({ "models/models.yml": "models: [{ name: fct_orders }]\n" });
    expect(await runCommand("mart.sql", { mart: "fct_orders" }, asOmar(repoDir))).toEqual({
      ok: true,
      result: null,
    });
    expect(
      await runCommand("mart.sql", { mart: "fct_orders" }, cube.as("sam@acme.com", repoDir)),
    ).toEqual(
      failed(
        "forbidden",
        "mart.sql needs the developer role or higher, or Dipper's support account.",
      ),
    );
  });
});
