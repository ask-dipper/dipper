import { describe, expect, it } from "bun:test";
import { warehouseSettings } from "./warehouse-settings.ts";

describe("warehouseSettings", () => {
  it("names Snowflake and its database, and nothing for DuckDB", () => {
    expect(warehouseSettings({ CUBEJS_DB_NAME: "beta" })).toEqual({});
    expect(warehouseSettings({ CUBEJS_DB_TYPE: "duckdb" })).toEqual({});
    expect(warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: "DEV" })).toEqual({
      warehouse: "snowflake",
      database: "DEV",
    });
  });

  it("leaves out a database that isn't a plain name", () => {
    expect(
      warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: "dev?password=synthetic" }),
    ).toEqual({ warehouse: "snowflake" });
  });

  it("refuses a warehouse Dipper can't write SQL for", () => {
    expect(() => warehouseSettings({ CUBEJS_DB_TYPE: "bigquery" })).toThrow(/CUBEJS_DB_TYPE/u);
  });
});
