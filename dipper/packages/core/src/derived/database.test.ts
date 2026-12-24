import { DuckDBInstance } from "@duckdb/node-api";
import { expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { runSqlOver } from "../test/sql.ts";

it("closes the database even when opening its connection fails", async () => {
  const close = vi.spyOn(DuckDBInstance.prototype, "closeSync");
  vi.spyOn(DuckDBInstance.prototype, "connect").mockRejectedValueOnce(new Error("No connection"));
  expect((await rejectionOf(runSqlOver({ tables: [], sql: "SELECT 1" }))).message).toMatch(
    "No connection",
  );
  expect(close).toHaveBeenCalledOnce();
});
