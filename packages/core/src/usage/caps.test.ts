import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { alertsCrossed, limitCheck, limitMessage, personLimit, type Caps } from "./caps.ts";
import type { LedgerRun } from "./ledger.ts";
import { memoryLedger } from "./memory.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const MONTH = "2026-06";

function run(person: string, costUsd: number): LedgerRun {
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
  };
}

async function spent(...runs: readonly [string, number][]) {
  const ledger = memoryLedger();
  for (const [person, cost] of runs) {
    await ledger.add(run(person, cost));
  }
  return ledger;
}

describe("limitCheck", () => {
  const reached = async (caps: Caps | undefined, email = SAM, month = MONTH) =>
    limitCheck(await spent([SAM, 5], [MAYA, 2]), caps, month, email);

  it("stops everyone at the workspace's limit, and nobody the month after", async () => {
    expect(await reached({ ceilingUsd: 7, people: {} }, MAYA)).toBe("workspace");
    expect(await reached({ ceilingUsd: 7, people: {} }, "new@acme.com")).toBe("workspace");
    expect(await reached({ ceilingUsd: 7.01, people: {} }, MAYA)).toBeUndefined();
    expect(await reached({ ceilingUsd: 7, people: {} }, MAYA, "2026-07")).toBeUndefined();
  });

  it("stops one person at theirs while the workspace has room", async () => {
    const caps = { ceilingUsd: 100, perPersonUsd: 5, people: {} };
    expect(await reached(caps)).toBe("person");
    expect(await reached(caps, "Sam@Acme.com")).toBe("person");
    expect(await reached(caps, MAYA)).toBeUndefined();
  });

  it("takes a person's own limit over the default, higher or lower", async () => {
    expect(await reached({ perPersonUsd: 5, people: { [SAM]: 6 } })).toBeUndefined();
    expect(await reached({ perPersonUsd: 50, people: { [MAYA]: 1 } }, MAYA)).toBe("person");
    expect(await reached({ people: { [SAM]: 4 } })).toBe("person");
  });

  it("names the workspace's when both are reached", async () => {
    expect(await reached({ ceilingUsd: 7, perPersonUsd: 1, people: {} })).toBe("workspace");
  });

  it("takes zero as no AI use, even before any", async () => {
    const none = memoryLedger();
    expect(await limitCheck(none, { ceilingUsd: 0, people: {} }, MONTH, SAM)).toBe("workspace");
    expect(await limitCheck(none, { perPersonUsd: 0, people: {} }, MONTH, SAM)).toBe("person");
    expect(await limitCheck(none, { perPersonUsd: 9, people: { [SAM]: 0 } }, MONTH, SAM)).toBe(
      "person",
    );
  });

  it("stops nobody where no limit is set", async () => {
    expect(await reached(undefined)).toBeUndefined();
    expect(await reached({ people: {} })).toBeUndefined();
    expect(await reached({ fairUseUsd: 1, people: {} })).toBeUndefined();
  });
});

describe("alertsCrossed", () => {
  const crossed = async (caps: Caps | undefined, earlier: [string, number][] = [[MAYA, 5]]) => {
    const booked = await (await spent(...earlier)).book([run(SAM, 5)]);
    return alertsCrossed(booked, caps, { month: MONTH, email: SAM });
  };

  it("tells of each workspace line once, with its amounts", async () => {
    const caps = { fairUseUsd: 8, ceilingUsd: 10, people: {} };
    const told = { month: MONTH, spentUsd: 10, fairUseUsd: 8, ceilingUsd: 10 };
    expect(await crossed(caps)).toEqual([
      { alert: "fair_use_80", ...told },
      { alert: "fair_use_100", ...told },
      { alert: "ceiling", ...told },
    ]);
    expect(await crossed(caps, [[MAYA, 10]])).toEqual([]);
  });

  it("tells of a person's limit with their spend, and never who", async () => {
    const alerts = await crossed({ perPersonUsd: 50, people: { [SAM]: 4, [MAYA]: 1 } });
    expect(alerts).toEqual([
      { alert: "person_limit", month: MONTH, spentUsd: 5, personLimitUsd: 4 },
    ]);
    expect(JSON.stringify(alerts)).not.toContain("@");
  });

  it("crosses no line that isn't set", async () => {
    expect(await crossed(undefined)).toEqual([]);
    expect(await crossed({ people: {} })).toEqual([]);
    expect((await crossed({ ceilingUsd: 9, people: {} })).map(({ alert }) => alert)).toEqual([
      "ceiling",
    ]);
  });
});

it("books one person's rows at a time", async () => {
  const refused = await rejectionOf(memoryLedger().book([run(SAM, 1), run(MAYA, 1)]));
  expect(refused.message).toContain("one person");
});

it("finds a person's limit in any case, and words neither refusal with an amount", () => {
  expect(personLimit({ perPersonUsd: 20, people: { [SAM]: 40 } }, " SAM@acme.com")).toBe(40);
  expect(personLimit({ perPersonUsd: 20, people: {} }, "constructor")).toBe(20);
  expect(limitMessage("person")).toContain("You've reached your AI limit");
  expect(limitMessage("workspace")).toContain("This workspace has reached its AI limit");
  expect(limitMessage("workspace") + limitMessage("person")).not.toContain("$");
});
