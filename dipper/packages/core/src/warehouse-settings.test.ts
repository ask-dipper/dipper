import { describe, expect, it } from "bun:test";
import { dbtSqlOf, warehouseSettings } from "./warehouse-settings.ts";

describe("warehouseSettings", () => {
  it("names MotherDuck and its database when Cube's DuckDB loads the motherduck extension", () => {
    expect(
      warehouseSettings({
        CUBEJS_DB_TYPE: "duckdb",
        CUBEJS_DB_DUCKDB_EXTENSIONS: "motherduck",
        CUBEJS_DB_NAME: "beta_blankets",
        CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN: "synthetic",
      }),
    ).toEqual({ kind: "motherduck", database: "beta_blankets" });
  });

  it("leaves out a MotherDuck database that isn't a plain name", () => {
    expect(
      warehouseSettings({
        CUBEJS_DB_DUCKDB_EXTENSIONS: "MotherDuck",
        CUBEJS_DB_NAME: "md:beta?motherduck_token=synthetic",
      }),
    ).toEqual({ kind: "motherduck" });
  });

  it("keeps a lake a lake, DuckDB DuckDB, and Snowflake's database", () => {
    expect(warehouseSettings({ CUBEJS_DB_DUCKDB_EXTENSIONS: "ducklake,postgres" })).toEqual({
      kind: "ducklake",
    });
    expect(warehouseSettings({ CUBEJS_DB_NAME: "beta" })).toEqual({ kind: "duckdb" });
    expect(warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: "DEV" })).toEqual({
      kind: "snowflake",
      database: "DEV",
    });
  });
});

describe("dbtSqlOf", () => {
  it("is DuckDB for a lake and for MotherDuck, and the warehouse's own otherwise", () => {
    expect(dbtSqlOf("motherduck")).toBe("duckdb");
    expect(dbtSqlOf("ducklake")).toBe("duckdb");
    expect(dbtSqlOf("snowflake")).toBe("snowflake");
  });
});
