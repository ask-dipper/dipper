import { expect, it } from "bun:test";
import { readConfig } from "@dipper/core";
import { isLocalRun } from "./config.ts";

const local = {
  DIPPER_DATA_DIR: "/tmp/dipper-e2e.fixture",
  DIPPER_REPO: "/tmp/dipper-e2e.fixture/client",
  DIPPER_SOURCE_SETTINGS_DIR: "/tmp/dipper-e2e.fixture/sources",
  DIPPER_PIPELINES_CONTRACT: "/tmp/pipelines/contract.json",
  DIPPER_CUBE_SECRET: "test-only",
  DIPPER_CUBE_URL: "http://127.0.0.1:12400/cubejs-api/v1",
  DIPPER_DAGSTER_URL: "http://127.0.0.1:12300",
  CUBEJS_DB_TYPE: "duckdb",
  CUBEJS_DB_DUCKDB_EXTENSIONS: "ducklake,postgres",
};

it("only drives the isolated checkout and loopback services", () => {
  expect(isLocalRun(readConfig(local))).toBe(true);
  expect(isLocalRun(readConfig({ ...local, DIPPER_REPO: "/path/to/a/real/client" }))).toBe(false);
  expect(
    isLocalRun(readConfig({ ...local, DIPPER_SOURCE_SETTINGS_DIR: "/path/to/real/credentials" })),
  ).toBe(false);
  expect(isLocalRun(readConfig({ ...local, CUBEJS_DB_TYPE: "snowflake" }))).toBe(false);
  expect(
    isLocalRun(readConfig({ ...local, DIPPER_DAGSTER_URL: "http://dagster.example:3000" })),
  ).toBe(false);
});
