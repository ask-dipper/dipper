import { expect, it } from "bun:test";
import type { Sql } from "../db/sql.ts";
import { sqlRoutines } from "./sql.ts";

it("pauses a routine for an error whose text Postgres would refuse", async () => {
  let asked: readonly unknown[] = [];
  const query: Sql["query"] = async (_text, values = []) => {
    asked = values;
    return Promise.resolve({ rows: [{ id: "a" }] });
  };
  const routines = sqlRoutines({ query, transaction: async (work) => work({ query }) });
  const at = "2026-11-18T14:00:00.000Z";
  const paused = { state: "paused", pausedReason: "Bad\0 row", updatedAt: at } as const;
  expect(await routines.setState("a", paused, at)).toBe(true);
  expect(asked).toContain("Bad row");
});
