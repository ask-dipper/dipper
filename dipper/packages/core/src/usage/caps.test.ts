import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { alertsCrossed, limitCheck, limitMessage, personLimit, type Caps } from "./caps.ts";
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

  it("stops a run on the host's key once the month passes the limit held there", async () => {
    const ledger = await spent([SAM, 3, true], [MAYA, 47]);
    expect(await limitCheck(ledger, undefined, MONTH, MAYA, { heldUsd: 50 })).toBe("host");
    expect(await limitCheck(ledger, undefined, MONTH, MAYA, { heldUsd: 51 })).toBeUndefined();
  });

  it("names the workspace's before the host's, and the host's before the person's", async () => {
    const ledger = await spent([SAM, 5, true]);
    const all = { ceilingUsd: 5, perPersonUsd: 5, people: {} };
    expect(await limitCheck(ledger, all, MONTH, SAM, { limitUsd: 5 })).toBe("workspace");
    expect(await limitCheck(ledger, { ...all, ceilingUsd: 6 }, MONTH, SAM, { limitUsd: 5 })).toBe(
      "host",
    );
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

  it("tells of 80% and 100% of the host's limit once, counting only what ran on their keys", async () => {
    const ledger = await spent([MAYA, 90]);
    const told = async (...runs: LedgerRun[]) =>
      alertsCrossed(await ledger.book(runs), undefined, {
        month: MONTH,
        email: SAM,
        hostLimitUsd: 10,
      });
    expect(await told(run(SAM, 40))).toEqual([]);
    expect(await told(run(SAM, 7, true), run(SAM, 9))).toEqual([]);
    const shared = { month: MONTH, hostLimitUsd: 10 };
    expect(await told(run(SAM, 1, true))).toEqual([{ alert: "host_80", spentUsd: 8, ...shared }]);
    expect(await told(run(SAM, 2, true))).toEqual([
      { alert: "host_limit", spentUsd: 10, ...shared },
    ]);
    expect(await told(run(SAM, 2, true))).toEqual([]);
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
  expect(limitMessage("host")).toBe(
    "This workspace has used up the AI its host pays for this month. An admin can add the workspace's own key in Settings, or it starts over next month. Apps keep working.",
  );
  expect(limitMessage("workspace") + limitMessage("person")).not.toContain("$");
});
