import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

function definition(outcome: unknown) {
  const success = Type.Object({
    ok: Type.Literal(true),
    result: Type.Object({ definition: Type.String() }),
  });
  expect(outcome).toMatchObject({ ok: true });
  return Value.Parse(success, outcome).result.definition;
}
const fake = fakeCube(resetCube);
const table = "lake.reporting.postal";
const columns = [
  { name: "zip", type: "VARCHAR", pii: false },
  { name: "city", type: "VARCHAR", pii: false },
];
const draft = {
  mart: "postal",
  table,
  warehouse: { columns },
  primary_key: "zip",
  title: "Geography",
  description: "One row per ZIP",
  groups: ["everyone"],
  metrics: [],
  dimensions: [{ column: "city", title: "City", type: "string" }],
};
async function developer() {
  return authorIn(fake, "omar@acme.com", await repoWithModel());
}
function metadata() {
  fake.draftMembers.set("everyone", [
    { name: "dipper_warehouse_query.dipper_n", kind: "dimension", type: "number" },
    { name: "dipper_warehouse_query.dipper_row", kind: "dimension", type: "string" },
  ]);
  fake.replies.push({
    annotation: {
      dimensions: {
        "dipper_warehouse_query.dipper_n": { type: "number", title: "N" },
        "dipper_warehouse_query.dipper_row": { type: "string", title: "Row" },
      },
      measures: {},
      timeDimensions: {},
    },
    data: columns.map(({ name, type }, i) => ({
      "dipper_warehouse_query.dipper_n": i + 1,
      "dipper_warehouse_query.dipper_row": JSON.stringify({
        column_name: name,
        data_type: type,
        is_nullable: "YES",
      }),
    })),
  });
}

it("discovers warehouse columns without dbt, only for developers", async () => {
  const who = await developer();
  metadata();
  expect(
    await runCommand("warehouse.catalog", { table }, authorIn(fake, "sam@acme.com", who.repoDir)),
  ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await runCommand("warehouse.catalog", { table }, who)).toMatchObject({
    ok: true,
    result: { columns: [{ name: "zip", type: "VARCHAR" }, { name: "city" }] },
  });
  metadata();
  expect(
    await runCommand(
      "warehouse.catalog",
      { database: "lake", schema: "reporting", table: "postal" },
      who,
    ),
  ).toMatchObject({
    ok: true,
    result: { columns: [{ name: "zip", type: "VARCHAR" }, { name: "city" }] },
  });
  expect(await runCommand("warehouse.catalog", { table: "postal" }, who)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  const badTable = await runCommand(
    "warehouse.catalog",
    { table: "lake.reporting.postal.extra" },
    who,
  );
  expect(badTable).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(badTable)).toContain("unqualified table name");
});
it("drafts directly on a table with an untested key", async () => {
  const who = await developer();
  metadata();
  const planned = await runCommand("cube.draft", draft, who);
  expect(planned).toMatchObject({ ok: true, result: { key: { tested: false } } });
  expect(definition(planned)).toContain(`sql_table: ${table}`);
});
it("writes checked SQL to transform and filter reviewed columns", async () => {
  const who = await developer();
  metadata();
  const warehouse = { columns, expressions: { city: "upper(city)" }, where: "zip IS NOT NULL" };
  expect(definition(await runCommand("cube.draft", { ...draft, warehouse }, who))).toMatch(
    /sql:.*SELECT.*upper/i,
  );
});
it("checks Snowflake discovery, paging and a normalized ZIP without dbt", async () => {
  const local = await developer();
  const who = { ...local, warehouse: { kind: "snowflake" } };
  metadata();
  expect(
    await runCommand("warehouse.catalog", { database: "shop", schema: "public", offset: 200 }, who),
  ).toMatchObject({ ok: true });
  metadata();
  expect(
    definition(
      await runCommand(
        "cube.draft",
        { ...draft, warehouse: { columns, expressions: { zip: "left(zip, 5)" } } },
        who,
      ),
    ),
  ).toMatch(/LEFT\(zip, 5\)/i);
});
it("checks a warehouse lookup and carries its privacy flag", async () => {
  const who = await developer();
  metadata();
  metadata();
  const lookup = {
    mart: "locations",
    table: "lake.reporting.locations",
    on: [{ column: "zip", to_column: "zip" }],
    columns: [{ column: "city", as: "office" }],
  };
  const warehouse = {
    columns,
    lookup_columns: {
      locations: columns.map((column) => ({ ...column, pii: column.name === "city" })),
    },
  };
  const dimensions = [{ column: "office", title: "Office", type: "string" }];
  const planned = await runCommand(
    "cube.draft",
    { ...draft, dimensions, warehouse, lookups: [lookup] },
    who,
  );
  expect(definition(planned)).toMatch(/LEFT JOIN lake.reporting.locations[^]*pii: true/);
});
it("supports multi-column and computed warehouse expressions while protecting PII", async () => {
  const who = await developer();
  metadata();
  const warehouse = {
    columns: [...columns, { name: "label", type: "VARCHAR", pii: false }],
    expressions: {
      city: "city || ', ' || zip",
      label: "upper(city || ' ' || zip)",
    },
  };
  const planned = await runCommand(
    "cube.draft",
    {
      ...draft,
      warehouse,
      dimensions: [{ column: "label", title: "Label", type: "string" }],
    },
    who,
  );
  expect(definition(planned)).toMatch(/\(\(city \|\| ', '\) \|\| zip\) AS city/i);
  expect(definition(planned)).toMatch(/AS "?label"?/i);

  // Non-PII expression cannot read a PII column
  metadata();
  expect(
    await runCommand(
      "cube.draft",
      {
        ...draft,
        warehouse: {
          columns: [
            { name: "zip", type: "VARCHAR", pii: true },
            { name: "city", type: "VARCHAR", pii: false },
          ],
          expressions: { city: "zip" },
        },
      },
      who,
    ),
  ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
});

it("supports validated read-only warehouse.sql with CTEs, window functions, and Snowflake QUALIFY", async () => {
  const who = await developer();
  const sqlDraft = {
    mart: "ranked_orders",
    primary_key: "zip",
    title: "Ranked orders",
    description: "Top row per zip",
    groups: ["everyone"],
    metrics: [],
    dimensions: [{ column: "zip", title: "ZIP", type: "string" }],
    warehouse: {
      columns: [
        { name: "zip", type: "VARCHAR", pii: false },
        { name: "rn", type: "BIGINT", pii: false },
      ],
      sql: "WITH base AS (SELECT zip, row_number() OVER (PARTITION BY zip ORDER BY zip) AS rn FROM lake.reporting.postal) SELECT zip, rn FROM base",
    },
  };
  const planned = await runCommand("cube.draft", sqlDraft, who);
  const text = definition(planned);
  expect(text).toMatch(/SELECT zip, rn FROM \(WITH base/i);
  expect(text).toContain("sql: true");

  await writeFile(join(who.repoDir, "model/cubes/ranked_orders.yml"), text);
  expect(
    await runCommand(
      "dimension.draft",
      { cube: "ranked_orders", column: "rn", name: "rank_num", title: "Rank", type: "number" },
      who,
    ),
  ).toMatchObject({ ok: true });
  metadata();
  expect(await runCommand("warehouse.catalog", { table }, who)).toMatchObject({
    ok: true,
    result: { cubes: ["ranked_orders"] },
  });

  // Snowflake QUALIFY
  const sf = { ...who, warehouse: { kind: "snowflake" } };
  const sfPlanned = await runCommand(
    "cube.draft",
    {
      ...sqlDraft,
      name: "sf_ranked",
      warehouse: {
        ...sqlDraft.warehouse,
        sql: "SELECT zip, COUNT(*) OVER (PARTITION BY zip) AS rn FROM lake.reporting.postal QUALIFY rn = 1",
      },
    },
    sf,
  );
  expect(definition(sfPlanned)).toMatch(/QUALIFY/i);

  // Mutual exclusion and unsafe SQL
  for (const warehouse of [
    { ...sqlDraft.warehouse, where: "zip IS NOT NULL" },
    { ...sqlDraft.warehouse, sql: "SELECT 1; DROP TABLE users" },
    { ...sqlDraft.warehouse, sql: "SELECT * FROM read_csv('a.csv')" },
    { ...sqlDraft.warehouse, sql: "SELECT getenv('HOME') AS zip, 1 AS rn" },
    { ...sqlDraft.warehouse, sql: "SELECT '{x}' AS zip, 1 AS rn" },
  ]) {
    expect(
      await runCommand("cube.draft", { ...sqlDraft, name: "bad_sql", warehouse }, who),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  }
});

it("rejects schema drift and unreviewed or unsafe SQL", async () => {
  const who = await developer();
  for (const warehouse of [
    { columns: [{ name: "zip", type: "INTEGER", pii: false }] },
    { columns, where: "secret IS NOT NULL" },
    { columns, expressions: { city: "secret" } },
    { columns, where: "1=1; DROP TABLE users" },
    { columns, expressions: { zip: "(select 1)" } },
    { columns, where: "getenv('HOME') is null" },
  ]) {
    metadata();
    expect(await runCommand("cube.draft", { ...draft, warehouse }, who)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
});

it("keeps reviewed metadata for later edits and reports SQL-backed dependencies", async () => {
  const who = await developer();
  metadata();
  const warehouse = {
    columns: columns.map((column) => ({ ...column, pii: column.name === "city" })),
    where: "zip is not null",
  };
  const text = definition(await runCommand("cube.draft", { ...draft, warehouse }, who));
  await writeFile(join(who.repoDir, "model/cubes/geography.yml"), text);
  const dimension = { cube: "geography", column: "city", title: "City", type: "string" };
  expect(await runCommand("dimension.draft", { ...dimension, name: "office" }, who)).toMatchObject({
    ok: true,
  });
  expect(await runCommand("dimension.draft", { ...dimension, pii: false }, who)).toMatchObject({
    ok: false,
  });
  expect(
    await runCommand("dimension.draft", { ...dimension, column: "unknown" }, who),
  ).toMatchObject({ ok: false });
  metadata();
  expect(await runCommand("warehouse.catalog", { table }, who)).toMatchObject({
    ok: true,
    result: { cubes: ["geography"] },
  });
});

it("keeps sensitive reviewed columns out of filters, segments and other cubes even without a public dimension", async () => {
  const who = await developer();
  const warehouse = {
    columns: columns.map((column) => ({ ...column, pii: column.name === "city" })),
  };
  const base = {
    ...draft,
    warehouse,
    dimensions: [{ column: "zip", title: "ZIP", type: "string" }],
  };
  metadata();
  const text = definition(await runCommand("cube.draft", base, who));
  await writeFile(join(who.repoDir, "model/cubes/geography.yml"), text);
  const other = { ...base, name: "other" };
  for (const input of [
    { ...other, warehouse: { columns, where: "city is not null" } },
    {
      ...other,
      segments: [
        { name: "has_city", title: "Has city", description: "Has a city", sql: "city is not null" },
      ],
    },
  ]) {
    metadata();
    expect(await runCommand("cube.draft", input, who)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
});

it("reads a MotherDuck warehouse in DuckDB's SQL and names it", async () => {
  const who = { ...(await developer()), warehouse: { kind: "motherduck", database: "beta" } };
  expect(await runCommand("warehouse.get", {}, who)).toMatchObject({
    ok: true,
    result: { kind: "motherduck", name: "MotherDuck", sql: "duckdb", database: "beta" },
  });
  metadata();
  expect(
    await runCommand("warehouse.catalog", { table: "beta.reporting.postal" }, who),
  ).toMatchObject({ ok: true, result: { columns: [{ name: "zip" }, { name: "city" }] } });
});
