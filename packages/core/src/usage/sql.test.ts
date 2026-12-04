import { describe, expect, it } from "vitest";
import type { Sql } from "../db/sql.ts";
import { readTotals } from "./sql.ts";

describe("readTotals", () => {
  it("only reads the daily totals, never changing the database", async () => {
    const statements: string[] = [];
    const query = async (text: string) => {
      statements.push(text);
      return Promise.resolve({ rows: [] });
    };
    const sql: Sql = {
      query,
      transaction: async <T>(work: (tx: { readonly query: typeof query }) => Promise<T>) =>
        work({ query }),
    };
    await expect(readTotals(sql, "2026-10-19", "2026-11-18")).resolves.toEqual([]);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/^SELECT\b[^;]*\bFROM usage_daily\b/);
  });
});
