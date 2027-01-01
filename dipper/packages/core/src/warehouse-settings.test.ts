import { describe, expect, it } from "bun:test";
import { warehouseSettings } from "./warehouse-settings.ts";

describe("warehouseSettings", () => {
  it("names Snowflake and its database, and DuckDB alone", () => {
    expect(warehouseSettings({ CUBEJS_DB_NAME: "beta" })).toEqual({ kind: "duckdb" });
    expect(warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: "DEV" })).toEqual({
      kind: "snowflake",
      database: "DEV",
    });
  });

  it("leaves out a database that isn't a plain name", () => {
    expect(
      warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: "dev?password=synthetic" }),
    ).toEqual({ kind: "snowflake" });
  });
});
