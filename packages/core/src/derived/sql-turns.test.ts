// One request's SQL runs take turns and share one time limit.
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { QueryResult } from "../cube/schema.ts";
import type { SqlRun } from "./run-sql.ts";
import { sqlTurns } from "./sql-turns.ts";

const EMPTY: QueryResult = { columns: [], rows: [], truncated: false };
const RUN: SqlRun = { sql: "SELECT 1", tables: [] };

describe("sqlTurns", () => {
  it("runs one at a time, each with the time the earlier runs left", async () => {
    let now = 0;
    let running = 0;
    const seen: { left: number | undefined; limit: number | undefined; at: number }[] = [];
    const runSql = sqlTurns({
      limitMs: 30_000,
      clock: () => now,
      runner: async (run) => {
        running += 1;
        expect(running).toBe(1);
        seen.push({ left: run.timeLeftMs, limit: run.timeLimitMs, at: now });
        await Promise.resolve();
        now += 10_000;
        running -= 1;
        return EMPTY;
      },
    });
    await Promise.all([runSql(RUN), runSql(RUN), runSql(RUN)]);
    expect(seen).toEqual([
      { left: 30_000, limit: 30_000, at: 0 },
      { left: 20_000, limit: 30_000, at: 10_000 },
      { left: 10_000, limit: 30_000, at: 20_000 },
    ]);
  });

  it("refuses a run once the request's limit is used up", async () => {
    let now = 0;
    const runSql = sqlTurns({
      limitMs: 30_000,
      clock: () => now,
      runner: async () => {
        now += 30_000;
        return Promise.resolve(EMPTY);
      },
    });
    await runSql(RUN);
    expect(await rejectionOf(runSql(RUN))).toMatchObject({
      code: "invalid_input",
      message: "The SQL took longer than 30 seconds. Simplify it.",
    });
  });

  it("lets the next run go after one fails", async () => {
    const runSql = sqlTurns({
      clock: () => 0,
      runner: async (run) =>
        run.sql === "bad" ? Promise.reject(new Error("no")) : Promise.resolve(EMPTY),
    });
    const failed = runSql({ ...RUN, sql: "bad" });
    const next = runSql(RUN);
    expect((await rejectionOf(failed)).message).toMatch("no");
    expect(await next).toEqual(EMPTY);
  });
});
