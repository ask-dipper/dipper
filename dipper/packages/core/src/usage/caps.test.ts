import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { limitCheck } from "./caps.ts";
import type { LedgerRun } from "./ledger.ts";
import { memoryLedger } from "./memory.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const MONTH = "2026-06";

function run(person: string, costUsd: number, hostKey = false): LedgerRun {
  return {
    at: "2026-06-10T12:00:00Z",
    month: MONTH,
    person,
    surface: "chat",
    conversation: `${person}-${String(costUsd)}`,
    model: "test/model",
    inputTokens: 10,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd,
    hostKey,
  };
}

async function spent(...runs: readonly [string, number, hostKey?: boolean][]) {
  const ledger = memoryLedger();
  for (const [person, cost, hostKey] of runs) {
    await ledger.add(run(person, cost, hostKey));
  }
  return ledger;
}

describe("limitCheck", () => {
  it("stops a run on the host's key at the host's limit, whoever spent it", async () => {
    const ledger = await spent([SAM, 3, true], [MAYA, 50]);
    const caps = { ceilingUsd: 100, perPersonUsd: 60, people: {} };
    expect(await limitCheck(ledger, caps, MONTH, MAYA, { limitUsd: 3 })).toBe("host");
    expect(await limitCheck(ledger, undefined, MONTH, "new@acme.com", { limitUsd: 3 })).toBe(
      "host",
    );
    expect(await limitCheck(ledger, caps, MONTH, MAYA, { limitUsd: 3.01 })).toBeUndefined();
    expect(await limitCheck(ledger, caps, "2026-07", MAYA, { limitUsd: 3 })).toBeUndefined();
    expect(await limitCheck(memoryLedger(), caps, MONTH, MAYA, { limitUsd: 0 })).toBe("host");
    // On the workspace's own key no host's limit is given.
    expect(await limitCheck(ledger, caps, MONTH, MAYA)).toBeUndefined();
  });
});

it("books one person's rows at a time", async () => {
  const refused = await rejectionOf(memoryLedger().book([run(SAM, 1), run(MAYA, 1)]));
  expect(refused.message).toContain("one person");
});
