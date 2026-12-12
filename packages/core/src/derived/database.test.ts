import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { parseSql, renderSql } from "./parse-sql.ts";
import { runSqlOver } from "./run-sql.ts";

it("releases the parser's connection and database on success and failure", async () => {
  const disconnect = vi.spyOn(DuckDBConnection.prototype, "closeSync");
  const close = vi.spyOn(DuckDBInstance.prototype, "closeSync");
  await parseSql("SELECT 1");
  expect(disconnect).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(await rejectionOf(renderSql("SELECT FROM"))).toBeInstanceOf(Error);
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(2);
});

it("closes the database even when opening its connection fails", async () => {
  const close = vi.spyOn(DuckDBInstance.prototype, "closeSync");
  vi.spyOn(DuckDBInstance.prototype, "connect").mockRejectedValueOnce(new Error("No connection"));
  expect((await rejectionOf(runSqlOver({ tables: [], sql: "SELECT 1" }))).message).toMatch(
    "No connection",
  );
  expect(close).toHaveBeenCalledOnce();
});
