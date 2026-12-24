// One request's SQL runs take turns and share one time limit.
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { QueryResult } from "../cube/schema.ts";
import type { SqlRun } from "./run-sql.ts";
import { sqlTurns, type RunSql } from "./sql-turns.ts";

const EMPTY: QueryResult = { columns: [], rows: [], truncated: false };
const RUN: SqlRun = { sql: "SELECT 1", tables: [] };
const CALLER = { owner: "sam@acme.com", signal: undefined };

/** Turns on a clock the test moves, whose every run waits and then runs its statement. */
function turnsOf({ waitMs, statementMs }: { waitMs: number; statementMs: number }) {
  let now = 0;
  let running = 0;
  const seen: { left: number; at: number }[] = [];
  const runSql: RunSql = sqlTurns(CALLER, {
    limitMs: 30_000,
    clock: () => now,
    runner: async ({ time }, caller) => {
      expect(caller).toBe(CALLER);
      running += 1;
      expect(running).toBe(1);
      await Promise.resolve();
      now += waitMs;
      await time?.spend(async (left) => {
        seen.push({ left, at: now });
        await Promise.resolve();
        now += statementMs;
      });
      running -= 1;
      return EMPTY;
    },
  });
  return { runSql, seen };
}

describe("sqlTurns", () => {
  it("runs one at a time, each with the time the earlier runs left", async () => {
    const { runSql, seen } = turnsOf({ waitMs: 0, statementMs: 10_000 });
    await Promise.all([runSql(RUN), runSql(RUN), runSql(RUN)]);
    expect(seen).toEqual([
      { left: 30_000, at: 0 },
      { left: 20_000, at: 10_000 },
      { left: 10_000, at: 20_000 },
    ]);
  });

  it("counts the time a statement runs, and none it waits", async () => {
    const { runSql, seen } = turnsOf({ waitMs: 40_000, statementMs: 10_000 });
    await Promise.all([runSql(RUN), runSql(RUN), runSql(RUN)]);
    expect(seen).toEqual([
      { left: 30_000, at: 40_000 },
      { left: 20_000, at: 90_000 },
      { left: 10_000, at: 140_000 },
    ]);
  });

  it("refuses a run before it starts once the request's limit is used up", async () => {
    const { runSql, seen } = turnsOf({ waitMs: 0, statementMs: 30_000 });
    await runSql(RUN);
    expect(await rejectionOf(runSql(RUN))).toMatchObject({
      code: "invalid_input",
      message: "The SQL took longer than 30 seconds. Simplify it.",
    });
    expect(seen).toHaveLength(1);
  });

  it("lets the next run go after one fails", async () => {
    const runSql = sqlTurns(CALLER, {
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
