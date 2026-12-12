import { describe, expect, it } from "bun:test";
import { warehouseSettings } from "./settings.ts";

describe("what Dipper may say of the warehouse", () => {
  it("is a lake when Cube's DuckDB loads DuckLake", () => {
    expect(
      warehouseSettings({
        CUBEJS_DB_TYPE: "duckdb",
        CUBEJS_DB_DUCKDB_EXTENSIONS: "httpfs, ducklake",
      }),
    ).toEqual({ kind: "ducklake" });
  });

  it("names Snowflake and the database Cube reads there", () => {
    expect(
      warehouseSettings({ CUBEJS_DB_TYPE: " Snowflake ", CUBEJS_DB_NAME: "DIPPER_SAMPLE_SHOP" }),
    ).toEqual({ kind: "snowflake", database: "DIPPER_SAMPLE_SHOP" });
  });

  it("never passes on the account, the user, the role, a key, or a password", () => {
    const facts = warehouseSettings({
      CUBEJS_DB_TYPE: "snowflake",
      CUBEJS_DB_NAME: "DIPPER_SAMPLE_SHOP",
      CUBEJS_DB_SNOWFLAKE_ACCOUNT: "ab12345.us-east-1",
      CUBEJS_DB_SNOWFLAKE_ROLE: "READER",
      CUBEJS_DB_SNOWFLAKE_WAREHOUSE: "COMPUTE",
      CUBEJS_DB_USER: "SERVICE",
      CUBEJS_DB_PASS: "hunter2",
      CUBEJS_DB_HOST: "db.internal",
      CUBEJS_DB_SNOWFLAKE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----",
    });
    expect(facts).toEqual({ kind: "snowflake", database: "DIPPER_SAMPLE_SHOP" });
  });

  it("leaves out a database name that isn't a plain name, which might be an address", () => {
    for (const name of ["postgres://user:pw@host/db", "db.internal:5432", "a b", ""]) {
      expect(warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: name })).toEqual({
        kind: "snowflake",
      });
    }
  });

  it("reads a kind that isn't a plain word as DuckDB, the default", () => {
    expect(warehouseSettings({ CUBEJS_DB_TYPE: "snow flake/1" })).toEqual({ kind: "duckdb" });
  });
});
