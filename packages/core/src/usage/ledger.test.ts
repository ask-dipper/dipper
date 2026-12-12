import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { monthIn, type LedgerRun } from "./ledger.ts";
import { LEDGER_ANSWERS, playLedger } from "./ledger-scenario.ts";
import { memoryLedger } from "./memory.ts";

/** A row of Sam's in November, costing `costUsd`. */
function row(costUsd: number, month = "2026-11"): LedgerRun {
  return {
    at: "2026-11-18T14:00:00.000Z",
    month,
    person: "sam@acme.com",
    surface: "chat",
    conversation: "c-1",
    model: "fireworks/deepseek-v4",
    inputTokens: 10,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd,
  };
}

describe("the usage ledger in memory", () => {
  it("answers the scenario", async () => {
    expect(await playLedger(memoryLedger())).toEqual(LEDGER_ANSWERS);
  });

  it("is gone with the process", () => {
    expect(memoryLedger().lasts).toBe(false);
  });
});

describe("booking a run's rows", () => {
  it("writes them and gives the month's spend just before and just after", async () => {
    const ledger = memoryLedger();
    await ledger.add(row(40));
    await ledger.add(row(500, "2026-10"));
    expect(await ledger.book([row(5), row(15)])).toEqual({ before: 40, after: 60 });
    expect(ledger.runs()).toHaveLength(4);
  });

  it("books one record after another, so no two see the same spend before them", async () => {
    const ledger = memoryLedger();
    const booked = await Promise.all([10, 20, 30].map(async (cost) => ledger.book([row(cost)])));
    const inOrder = booked.toSorted((a, b) => a.before - b.before);
    expect(inOrder[0]?.before).toBe(0);
    expect(inOrder.slice(1).map(({ before }) => before)).toEqual(
      inOrder.slice(0, -1).map(({ after }) => after),
    );
    expect(inOrder.at(-1)?.after).toBe(60);
  });

  it("takes rows of one month only", async () => {
    const ledger = memoryLedger();
    expect((await rejectionOf(ledger.book([row(5), row(5, "2026-10")]))).message).toMatch(
      /one month/,
    );
    expect((await rejectionOf(ledger.book([]))).message).toMatch(/one month/);
    expect(ledger.runs()).toEqual([]);
  });
});

describe("the month of a run", () => {
  it("is the month in the client's time zone", () => {
    const halloweenNight = new Date("2026-11-01T02:00:00.000Z");
    expect(monthIn("America/New_York", halloweenNight)).toBe("2026-10");
    expect(monthIn("UTC", halloweenNight)).toBe("2026-11");
  });
});
