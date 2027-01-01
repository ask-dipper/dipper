// What a spending limit stops (concept/models-and-usage.md#caps): a message and a routine, for the
// person at theirs or for everyone at the workspace's, and what the host is told.
import { memoryLedger, startFakeCube, type Caps, type UsageAlert } from "@dipper/core";
import { afterAll, expect, it } from "bun:test";
import { limitsWording } from "../hooks/limits-wording.ts";
import { recordRun, type Spending } from "../usage/spending.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

it("tells the host once that a person reached their limit, without saying who", async () => {
  const alerts: UsageAlert[] = [];
  const client = async () =>
    Promise.resolve({ timezone: "UTC", caps: { people: { [SAM]: 2 } } satisfies Caps });
  const spending: Spending = {
    ledger: memoryLedger(),
    contextOf: client,
    clientOf: client,
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    onAlert: (alert) => alerts.push(alert),
  };
  for (const conversation of ["1", "2", "3"]) {
    const bucket = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 1.5 } };
    await recordRun(spending, {
      conversation,
      person: SAM,
      usage: { models: { "test/model": bucket }, tools: {} },
    });
  }
  expect(alerts).toEqual([
    { alert: "person_limit", month: "2026-11", spentUsd: 3, personLimitUsd: 2 },
  ]);
});

it("asks about a change with every amount in it", () => {
  const { effect } = limitsWording({
    workspaceUsd: 150,
    personUsd: null,
    people: [
      { email: SAM, usd: 0 },
      { email: MAYA, usd: null },
    ],
  });
  expect(effect).toBe(
    "The agent stops for everyone at $150 a month. Each person has no limit unless they have their own. The agent stops for sam@acme.com at $0 a month. maya@acme.com goes back to the limit for each person. Takes effect straight away.",
  );
});
