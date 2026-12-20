import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { checkSelect, checkSelectWithTables } from "./select.ts";

describe("a developer's query of the warehouse", () => {
  it("takes one SELECT over named tables, and gives it back with no comment or semicolon", async () => {
    expect(
      await checkSelect(
        "with d as (select sku, count(*) as n from development_check_dim_products_marts.dim_products group by sku having count(*) > 1) -- dupes\nselect * from d order by n desc;",
      ),
    ).toBe(
      "WITH d AS (SELECT sku, count_star() AS n FROM development_check_dim_products_marts.dim_products GROUP BY sku HAVING (count_star() > 1))SELECT * FROM d ORDER BY n DESC",
    );
  });

  it("reads joins, unions, subqueries, and the warehouse's list of columns", async () => {
    for (const sql of [
      "select o.id from lake.marts.fct_orders o join lake.marts.dim_customers c using (customer_id) limit 5",
      "select id from raw_shopify.orders union all select id from raw_shopify.orders_archive",
      "select * from (select table_name from information_schema.columns) where table_name ilike '%order%'",
      "select {'a': 1} as s",
    ]) {
      expect(await checkSelect(sql)).toEqual<unknown>(expect.any(String));
    }
  });

  it("refuses anything but one SELECT", async () => {
    expect((await rejectionOf(checkSelect("delete from marts.fct_orders"))).message).toMatch(
      /isn't one SELECT DuckDB can read/u,
    );
    expect((await rejectionOf(checkSelect("select 1; select 2"))).message).toMatch(
      /no second statement/u,
    );
  });

  it("refuses a read of a file, a table function, or DESCRIBE", async () => {
    expect(
      (await rejectionOf(checkSelect("select * from read_text('/proc/self/environ')"))).message,
    ).toMatch(/table function/u);
    expect(
      (
        await rejectionOf(
          checkSelect("select * from marts.t, lateral (select * from read_csv('/etc/hosts'))"),
        )
      ).message,
    ).toMatch(/table function/u);
    expect((await rejectionOf(checkSelect("describe marts.fct_orders"))).message).toMatch(
      /information_schema/u,
    );
    for (const file of [`'/etc/hosts.csv'`, `"/tmp/x"."csv"`, `marts."../x.parquet"`]) {
      expect((await rejectionOf(checkSelect(`select * from ${file}`))).message).toMatch(
        /only letters, digits/u,
      );
    }
  });

  it("refuses DuckDB's own settings, which hold Cube's keys", async () => {
    for (const sql of [
      "select current_setting('s3_secret_access_key')",
      "select * from pg_catalog.pg_settings",
      "select * from pg_settings",
      "select * from system.main.duckdb_logs",
      "select * from main.duckdb_databases",
    ]) {
      expect(await rejectionOf(checkSelect(sql))).toMatchObject({ code: "invalid_input" });
    }
  });

  it("refuses braces, which Cube reads as its own", async () => {
    expect((await rejectionOf(checkSelect("select '{CUBE}' as x"))).message).toMatch(/chr\(123\)/u);
  });
});

describe("the tables a query reads", () => {
  it("names the warehouse's tables, never the query's own CTEs", async () => {
    const { tables } = await checkSelectWithTables(
      "with qualifying as (select customer_id from lake.marts.fct_orders), summary as (select count(*) as n from qualifying), data_through as (select max(ordered_at) as d from lake.marts.fct_orders) select * from summary cross join data_through join lake.marts.dim_customers c on true",
    );
    expect(tables).toEqual(["lake.marts.fct_orders", "lake.marts.dim_customers"]);
  });
});
