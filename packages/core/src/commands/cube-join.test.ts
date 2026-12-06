// cube.join.preview, cube.join.add, and cube.join.remove (concept/metrics.md#joining-cubes), over
// a made-up client repo with a small dbt project and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import type { Context, Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { readTablesNamed } from "../sources/raw-read.ts";
import { logOf } from "./client-repo.ts";
import { cubeAnswers } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import {
  authorIn,
  cubeRuns,
  ORDERS,
  ordersIn,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";

vi.mock(import("../sources/raw-read.ts"), async (original) => ({
  ...(await original()),
  readTablesNamed: vi.fn(),
}));

const fake = fakeCube((cube) => {
  resetCube(cube);
  cube.members.get("everyone")?.push({ name: "orders.email", kind: "dimension", type: "string" });
});

/** The marts: dbt says every visit's order is an order, and tests no column of products. */
const MARTS = `models:
  - name: fct_orders
    columns:
      - { name: order_id, data_tests: [unique, not_null] }
      - { name: variant_id }
  - name: dim_products
    columns:
      - { name: variant_id }
      - { name: shop_id }
  - name: fct_visits
    columns:
      - { name: visit_id, data_tests: [unique] }
      - name: order_id
        data_tests:
          - relationships: { arguments: { to: ref('fct_orders'), field: order_id } }
      - { name: variant_id }
      - { name: store_id }
`;

const key = (name: string, hidden = ""): string =>
  `    dimensions:\n      - name: ${name}\n        sql: ${name}\n        type: number\n        primary_key: true\n${hidden}`;

/** Orders with a key, which a join to it needs. */
const KEYED = ORDERS.replace("    dimensions:\n", key("order_id"));

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

const fileOf = (repoDir: string, name: string): string =>
  join(repoDir, "model", "cubes", `${name}.yml`);

/** Omar, a developer, in a new repo whose orders and products have keys, beside the marts. */
async function omar(orders = KEYED): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  await mkdir(join(repoDir, "transform", "models"), { recursive: true });
  await writeFile(join(repoDir, "transform", "models", "marts.yml"), MARTS);
  await writeFile(fileOf(repoDir, "orders"), orders);
  const products = await readFile(fileOf(repoDir, "products"), "utf8");
  await writeFile(
    fileOf(repoDir, "products"),
    products + key("variant_id", "        public: false\n"),
  );
  await git(repoDir, ["add", "."]);
  await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Add marts and keys"]);
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const TO_ORDERS = { cube: "visits", to: "orders" };
const TO_PRODUCTS = {
  cube: "visits",
  to: "products",
  column: "variant_id",
  to_column: "variant_id",
};

const COMPOSITE = {
  cube: "visits",
  to: "products",
  columns: [
    { column: "variant_id", to_column: "variant_id" },
    { column: "store_id", to_column: "shop_id" },
  ],
};

const JOINED = {
  ...TO_ORDERS,
  file: "model/cubes/visits.yml",
  sql: "{CUBE}.order_id = {orders}.order_id",
  warnings: [],
};

describe("a one-to-one join", () => {
  it("is refused unless dbt tests the cube's own join column as unique", async () => {
    const { who } = await omar();
    const preview = async (ask: object): Promise<Envelope> =>
      runCommand("cube.join.preview", { ...TO_ORDERS, relationship: "one_to_one", ...ask }, who);
    await expect(preview({}).then(text)).resolves.toBe(
      "dbt doesn't test order_id of fct_visits as unique, so the join can't be one-to-one. Add the test in dbt, or join many-to-one.",
    );
    cubeRuns(fake, "visits.sessions");
    await expect(preview({ column: "visit_id", to_column: "order_id" })).resolves.toMatchObject({
      ok: true,
      result: { sql: "{CUBE}.visit_id = {orders}.order_id" },
    });
  });

  it("is written as one_to_one", async () => {
    const { repoDir, who } = await omar();
    cubeRuns(fake, "visits.sessions");
    const added = await runCommand(
      "cube.join.add",
      {
        ...TO_ORDERS,
        column: "visit_id",
        to_column: "order_id",
        relationship: "one_to_one",
      },
      who,
    );
    expect(added.ok).toBe(true);
    expect(await readFile(fileOf(repoDir, "visits"), "utf8")).toContain("relationship: one_to_one");
  });
});

describe("cube.join.preview", () => {
  it("shows the join dbt's relationships test names, runs it in Cube, and writes nothing", async () => {
    const { repoDir, who } = await omar();
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    cubeRuns(fake, "visits.sessions");
    await expect(runCommand("cube.join.preview", TO_ORDERS, who)).resolves.toEqual({
      ok: true,
      result: { ...JOINED, key: { column: "order_id", tested: true } },
    });
    expect(JSON.stringify(fake.queries)).toContain(
      '"measures":["visits.sessions"],"dimensions":["orders.email"]',
    );
    await expect(readFile(fileOf(repoDir, "visits"), "utf8")).resolves.toBe(visits);
  });

  it("has Cube count a column dbt doesn't test, and says when it repeats", async () => {
    const { who } = await omar();
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 40, "products.dipper_keys": 38 });
    cubeRuns(fake, "visits.sessions");
    const shown = await runCommand("cube.join.preview", TO_PRODUCTS, who);
    // No query may name the products' key, so the one across the join names a metric of each.
    expect(JSON.stringify(fake.queries.at(-1))).toContain(
      '"measures":["visits.sessions","products.count"],"limit":1',
    );
    expect(shown).toMatchObject({
      ok: true,
      result: {
        key: { column: "variant_id", tested: false, rows: 40, values: 38 },
        warnings: [
          "variant_id isn't different on every row of products: its 40 rows hold 38 values. Joining on it would count visits's rows more than once, so the join wasn't added. Join on a column that tells products's rows apart. If each visits row meets many products rows, join products to visits instead: a join starts from the cube with many rows.",
        ],
      },
    });
  });
});

describe("cube.join.add", () => {
  it("adds the join to the cube's file, once Cube runs a query across it", async () => {
    const { repoDir, who } = await omar();
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    cubeRuns(fake, "visits.sessions");
    await expect(runCommand("cube.join.add", TO_ORDERS, who)).resolves.toEqual({
      ok: true,
      result: JOINED,
    });
    await expect(readFile(fileOf(repoDir, "visits"), "utf8")).resolves.toBe(
      `${visits}    joins:\n      - name: orders\n        sql: "{CUBE}.order_id = {orders}.order_id"\n        relationship: many_to_one\n`,
    );
    await expect(logOf(repoDir)).resolves.toContain("omar@acme.com: Join visits to orders");
  });

  it("refuses a column Cube counts as repeating, and adds one it counts as unique", async () => {
    const { repoDir, who } = await omar();
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 40, "products.dipper_keys": 38 });
    const refused = await runCommand("cube.join.add", TO_PRODUCTS, who);
    expect(text(refused)).toContain("its 40 rows hold 38 values");
    await expect(readFile(fileOf(repoDir, "visits"), "utf8")).resolves.toBe(visits);
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 40, "products.dipper_keys": 40 });
    cubeRuns(fake, "visits.sessions");
    const added = await runCommand("cube.join.add", TO_PRODUCTS, who);
    expect(added).toMatchObject({
      ok: true,
      result: {
        sql: "{CUBE}.variant_id = {products}.variant_id",
        warnings: [
          "dbt doesn't test that every variant_id of fct_visits is found in dim_products.variant_id, so rows with no match show under an empty value.",
          "dbt doesn't test dim_products.variant_id as unique, so Cube counts it before the join is added. A unique test in dbt would keep it so.",
        ],
      },
    });
  });

  it("counts the joined columns together, then saves both comparisons only for a unique key", async () => {
    const { repoDir, who } = await omar();
    const columns = { variant_id: "VARCHAR", store_id: "INTEGER", shop_id: "INTEGER" };
    vi.mocked(readTablesNamed).mockResolvedValue([
      { catalog: "lake", schema: "marts", name: "fct_visits", columns },
      { catalog: "lake", schema: "marts", name: "dim_products", columns },
    ]);
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    const sql =
      "{CUBE}.variant_id = {products}.variant_id AND {CUBE}.store_id = {products}.shop_id";
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 40, "products.dipper_keys": 38 });
    cubeRuns(fake, "visits.sessions");
    await expect(runCommand("cube.join.preview", COMPOSITE, who)).resolves.toMatchObject({
      ok: true,
      result: { sql, key: { column: "variant_id, shop_id", tested: false, rows: 40, values: 38 } },
    });
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 40, "products.dipper_keys": 38 });
    expect(text(await runCommand("cube.join.add", COMPOSITE, who))).toContain(
      "its 40 rows hold 38 values",
    );
    await expect(readFile(fileOf(repoDir, "visits"), "utf8")).resolves.toBe(visits);
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 40, "products.dipper_keys": 40 });
    cubeRuns(fake, "visits.sessions");
    await expect(runCommand("cube.join.add", COMPOSITE, who)).resolves.toMatchObject({
      ok: true,
      result: { sql },
    });
    expect(parse(await readFile(fileOf(repoDir, "visits"), "utf8"))).toHaveProperty(
      ["cubes", 0, "joins"],
      expect.arrayContaining([expect.objectContaining({ sql })]),
    );
  });

  it("refuses composite keys mixed with single columns, unknown columns, or repeated columns", async () => {
    const { who } = await omar();
    const add = async (input: unknown): Promise<string> =>
      text(await runCommand("cube.join.add", input, who));
    await expect(add({ ...COMPOSITE, column: "variant_id" })).resolves.toContain(
      "Give columns or column and to_column, not both.",
    );
    await expect(
      add({
        ...COMPOSITE,
        columns: [COMPOSITE.columns[0], { column: "sku", to_column: "shop_id" }],
      }),
    ).resolves.toContain("fct_visits has no column sku described in dbt");
    await expect(
      add({
        ...COMPOSITE,
        columns: [COMPOSITE.columns[0], { column: "store_id", to_column: "variant_id" }],
      }),
    ).resolves.toContain("dim_products.variant_id is named more than once");
    expect(fake.queries).toHaveLength(0);
  });

  it("refuses a join that is there, one to itself, one with no columns, and a cube with no key", async () => {
    const { repoDir, who } = await omar();
    const add = async (input: unknown): Promise<string> =>
      text(await runCommand("cube.join.add", input, who));
    await expect(add({ cube: "orders", to: "products" })).resolves.toBe(
      "orders already joins products. To change the join, remove it with cube.join.remove and add it again.",
    );
    await expect(add({ cube: "products", to: "orders" })).resolves.toBe(
      "orders already joins products, and Cube follows that join both ways, so products's metrics can already be split by orders's dimensions. To find products with no orders, add a count of orders to products's dbt model with dbt.draft, then a dimension for it. To compare two fact cubes by the dimensions they share, use a multi-fact view.",
    );
    await expect(add({ cube: "visits", to: "visits" })).resolves.toBe(
      "A cube isn't joined to itself.",
    );
    await expect(add({ cube: "visits", to: "products" })).resolves.toBe(
      "dbt has no relationships test from fct_visits to dim_products, so name the columns with column and to_column.",
    );
    await expect(add({ ...TO_PRODUCTS, to_column: "sku" })).resolves.toBe(
      "dim_products has no column sku described in dbt. Its columns: variant_id, shop_id.",
    );
    await expect(add({ cube: "orders", to: "visits", column: "order_id" })).resolves.toBe(
      "The visits cube has no key, which Cube needs to join it. Give it one with cube.change and primary_key first.",
    );
    await expect(ordersIn(repoDir)).resolves.toBe(KEYED);
    expect(fake.queries).toHaveLength(0);
  });

  it("joins a cube with SQL written by hand by the mart its meta names, and refuses one with none", async () => {
    const { repoDir, who } = await omar();
    const hand = (meta: string): string =>
      `cubes:\n  - name: visits\n    sql: SELECT * FROM lake.marts.fct_visits WHERE NOT is_bot\n${meta}    measures:\n      - name: sessions\n        type: count\n`;
    await writeFile(fileOf(repoDir, "visits"), hand(""));
    await expect(runCommand("cube.join.add", TO_ORDERS, who).then(text)).resolves.toBe(
      "The visits cube reads SQL of its own, so Dipper can't tell what columns it has. Name the dbt mart whose columns its SQL returns with cube.change and mart first.",
    );
    await writeFile(fileOf(repoDir, "visits"), hand("    meta: { mart: fct_visits }\n"));
    cubeRuns(fake, "visits.sessions");
    await expect(runCommand("cube.join.add", TO_ORDERS, who)).resolves.toEqual({
      ok: true,
      result: JOINED,
    });
    await expect(runCommand("cube.join.add", COMPOSITE, who).then(text)).resolves.toBe(
      "The visits cube reads SQL of its own, not a table, so Dipper can't check that the joined columns have the same warehouse type. Join it on one column, or write the join in the client repo.",
    );
  });

  it("writes nothing when Cube can't run a query across it", async () => {
    const { repoDir, who } = await omar();
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    fake.replies.push({ error: "Compile error" });
    const failed = await runCommand("cube.join.add", TO_ORDERS, who);
    expect(text(failed)).toContain(
      "Cube couldn't run visits joined to orders, so nothing was changed.",
    );
    await expect(readFile(fileOf(repoDir, "visits"), "utf8")).resolves.toBe(visits);
  });

  it("is for the people who may change the model", async () => {
    const { repoDir, who } = await omar();
    const sam = { ...who, ...authorIn(fake, "sam@acme.com", repoDir) };
    for (const command of ["cube.join.preview", "cube.join.add"]) {
      const refused = await runCommand(command, TO_ORDERS, sam);
      expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
  });
});

describe("cube.join.remove", () => {
  it("refuses to remove an intermediate hop used by a managed view before asking Cube", async () => {
    const { repoDir, who } = await omar();
    const views = join(repoDir, "model", "views");
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    await mkdir(views);
    await writeFile(
      fileOf(repoDir, "visits"),
      `${visits}    joins: [{ name: orders, relationship: many_to_one }]\n`,
    );
    await writeFile(
      fileOf(repoDir, "products"),
      "cubes: [{ name: products, dimensions: [{ name: category, type: string }] }]\n",
    );
    await writeFile(
      join(views, "sales.yml"),
      `views:
  - name: sales
    meta: { made_in_dipper: true }
    cubes:
      - { join_path: visits, includes: [sessions] }
      - { join_path: visits.orders.products, includes: [category] }
    access_policy: [{ group: everyone, member_level: { includes: [sessions, category] } }]
`,
    );
    cubeRuns(fake, "orders.count");
    await expect(
      runCommand("cube.join.remove", { cube: "orders", to: "products" }, who),
    ).resolves.toMatchObject({
      ok: false,
      error: {
        code: "conflict",
        message:
          "View sales: orders no longer joins products as many-to-one or one-to-one. Fix the affected views before making this change.",
      },
    });
    expect(fake.queries).toEqual([]);
    await expect(ordersIn(repoDir)).resolves.toBe(KEYED);
  });

  it("removes a join nothing reads across, once Cube runs the cube without it", async () => {
    const { repoDir, who } = await omar();
    cubeRuns(fake, "orders.count");
    await expect(
      runCommand("cube.join.remove", { cube: "orders", to: "products" }, who),
    ).resolves.toEqual({
      ok: true,
      result: { cube: "orders", to: "products", file: "model/cubes/orders.yml" },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(
      KEYED.replace(
        '    joins:\n      - name: products\n        sql: "{CUBE}.variant_id = {products.variant_id}"\n        relationship: many_to_one\n',
        "",
      ),
    );
    await expect(logOf(repoDir)).resolves.toContain(
      "omar@acme.com: Remove the join from orders to products",
    );
  });

  it("refuses while a metric or an app reads both sides, and says when there is no such join", async () => {
    const built = KEYED.replace(
      "    dimensions:",
      '      - name: per_product\n        sql: "{count} / NULLIF({products.count}, 0)"\n        type: number\n    dimensions:',
    );
    const { repoDir, who } = await omar(built);
    const app = join(repoDir, "apps", "sales", "app.yaml");
    // One dataset reads both sides together. Another that reads only products wouldn't count.
    const sales = (await readFile(app, "utf8")).replace(
      "  totals:",
      "  split: { measures: [orders.count], dimensions: [products.count] }\n  totals:",
    );
    await writeFile(app, sales);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--all", "--message=Name products"]);
    const remove = async (input: unknown): Promise<string> =>
      text(await runCommand("cube.join.remove", input, who));
    await expect(remove({ cube: "orders", to: "products" })).resolves.toBe(
      "The join from orders to products is used by the app sales, orders.per_product, which read both sides of it together. A join can be removed only while nothing does, so nothing that reads it breaks. Take it out of those first.",
    );
    await expect(remove({ cube: "visits", to: "orders" })).resolves.toBe(
      "visits has no join to orders.",
    );
    await expect(ordersIn(repoDir)).resolves.toBe(built);
  });
});
