import { describe, expect, it } from "vitest";
import { alertsCrossed, ceilingCheck } from "./caps.ts";
import { memoryLedger } from "./memory.ts";

const CAPS = { fairUseUsd: 50, ceilingUsd: 150 };

function run(costUsd: number, month = "2026-11") {
  return {
    at: "2026-11-10T12:00:00.000Z",
    month,
    person: "sam@acme.com",
    surface: "chat" as const,
    conversation: "c-1",
    model: "faux/faux-1",
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd,
  };
}

describe("the ceiling", () => {
  it("stops new runs at it, counting only the month's spend", async () => {
    const ledger = memoryLedger();
    await ledger.add(run(100));
    await ledger.add(run(50));
    await ledger.add(run(400, "2026-10"));
    await expect(ceilingCheck(ledger, CAPS, "2026-11")).resolves.toMatchObject({
      reached: true,
    });
    await expect(ceilingCheck(ledger, CAPS, "2026-12")).resolves.toMatchObject({
      reached: false,
    });
  });
});

describe("cap alerts", () => {
  it("fire once as spend crosses 80% and 100% of fair use, and the ceiling", () => {
    expect(alertsCrossed(10, 39.99, CAPS)).toEqual([]);
    expect(alertsCrossed(39.99, 40, CAPS)).toEqual(["fair_use_80"]);
    expect(alertsCrossed(40, 45, CAPS)).toEqual([]);
    expect(alertsCrossed(45, 160, CAPS)).toEqual(["fair_use_100", "ceiling"]);
    expect(alertsCrossed(0, 60, CAPS)).toEqual(["fair_use_80", "fair_use_100"]);
  });
});
