import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { checkSelect } from "./select.ts";

describe("a developer's query of the warehouse", () => {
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
});
