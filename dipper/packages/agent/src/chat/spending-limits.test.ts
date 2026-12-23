// What a spending limit stops (concept/models-and-usage.md#caps): a message and a routine, for the
// person at theirs or for everyone at the workspace's, and what the host is told.
import {
  fixtureRepo,
  limitMessage,
  memoryLedger,
  startFakeCube,
  type Caps,
  type Routine,
  type UsageAlert,
} from "@dipper/core";
import { afterAll, describe, expect, it, onTestFinished } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { limitsWording } from "../hooks/limits-wording.ts";
import { recordRun, type Spending } from "../usage/spending.ts";
import { testAgent } from "../test/fixtures.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";
const repoDir = await fixtureRepo();
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

/** The agent in a month when sam has spent $5 and nobody else anything. */
async function agentWith(caps: Caps) {
  const ledger = memoryLedger();
  await ledger.add({
    at: "2026-11-10T12:00:00Z",
    month: "2026-11",
    person: SAM,
    surface: "chat",
    conversation: "before",
    model: "test/model",
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 5,
    hostKey: true,
  });
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    ledger,
    caps,
    onError: () => undefined,
  });
  onTestFinished(async () => agent.close());
  return agent;
}

const sending = async (caps: Caps, email: string) => {
  const agent = await agentWith(caps);
  const { id } = await agent.create(email);
  return agent.send(email, id, { text: "How many orders came in?" });
};

describe("a message", () => {
  it("is refused for the person at their limit, and nobody else", async () => {
    const caps = { ceilingUsd: 100, perPersonUsd: 5, people: {} };
    expect((await rejectionOf(sending(caps, SAM))).message).toBe(limitMessage("person"));
    await sending(caps, MAYA);
    await sending({ ...caps, people: { [SAM]: 6 } }, SAM);
  });

  it("is refused for everyone at the workspace's limit", async () => {
    const refused = await rejectionOf(sending({ ceilingUsd: 5, people: {} }, MAYA));
    expect(refused.message).toBe(limitMessage("workspace"));
  });
});

it("skips a routine whose owner is at their limit, and says which limit it was", async () => {
  const start = async (caps: Caps) => {
    const agent = await agentWith(caps);
    const { id } = await agent.create(SAM);
    const routine: Routine = {
      id: "r-1",
      name: "Morning numbers",
      owner: SAM,
      kind: "one_off",
      schedule: null,
      runAt: "2026-11-18T14:00:00.000Z",
      prompt: "How were sales?",
      skill: null,
      skillInputs: {},
      delivery: "always",
      conversation: id,
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-17T14:00:00.000Z",
      updatedAt: "2026-11-17T14:00:00.000Z",
      grants: [],
      lastRun: null,
      spendUsd: 0,
    };
    return agent.routineRunner.start(routine, {
      requestId: "routine:r-1",
      at: new Date("2026-11-18T14:00:00.000Z"),
    });
  };
  expect(await start({ perPersonUsd: 5, people: {} })).toMatchObject({
    outcome: "skipped",
    reason: "person_limit",
  });
  expect(await start({ ceilingUsd: 5, people: {} })).toMatchObject({
    outcome: "skipped",
    reason: "ceiling",
  });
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
  const { allowing } = limitsWording({
    workspaceUsd: 150,
    personUsd: null,
    people: [
      { email: SAM, usd: 0 },
      { email: MAYA, usd: null },
    ],
  });
  expect(allowing).toBe(
    "The agent stops for everyone at $150 a month. Each person has no limit unless they have their own. The agent stops for sam@acme.com at $0 a month. maya@acme.com goes back to the limit for each person. Takes effect straight away.",
  );
});
