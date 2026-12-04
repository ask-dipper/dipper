import { describe, expect, it } from "vitest";
import { checkSelect } from "./select.ts";

describe("a developer's query of the warehouse", () => {
  it("takes one SELECT over named tables, and gives it back with no comment or semicolon", async () => {
    await expect(
      checkSelect(
        "with d as (select sku, count(*) as n from development_check_dim_products_marts.dim_products group by sku having count(*) > 1) -- dupes\nselect * from d order by n desc;",
      ),
    ).resolves.toBe(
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
      await expect(checkSelect(sql)).resolves.toEqual(expect.any(String));
    }
  });

  it("refuses anything but one SELECT", async () => {
    await expect(checkSelect("delete from marts.fct_orders")).rejects.toThrow(
      /isn't one SELECT DuckDB can read/u,
    );
    await expect(checkSelect("select 1; select 2")).rejects.toThrow(/no second statement/u);
  });

  it("refuses a read of a file, a table function, or DESCRIBE", async () => {
    await expect(checkSelect("select * from read_text('/proc/self/environ')")).rejects.toThrow(
      /table function/u,
    );
    await expect(
      checkSelect("select * from marts.t, lateral (select * from read_csv('/etc/hosts'))"),
    ).rejects.toThrow(/table function/u);
    await expect(checkSelect("describe marts.fct_orders")).rejects.toThrow(/information_schema/u);
    for (const file of [`'/etc/hosts.csv'`, `"/tmp/x"."csv"`, `marts."../x.parquet"`]) {
      await expect(checkSelect(`select * from ${file}`)).rejects.toThrow(/only letters, digits/u);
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
      await expect(checkSelect(sql)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  it("refuses braces, which Cube reads as its own", async () => {
    await expect(checkSelect("select '{CUBE}' as x")).rejects.toThrow(/chr\(123\)/u);
  });
});
