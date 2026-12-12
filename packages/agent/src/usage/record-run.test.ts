// Recording a run's spend: alerts that fire once however records overlap, and spend that is written
// even once its person has left access.yaml (concept/models-and-usage.md#caps).
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryLedger, type UsageLedger } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { testAgent, testRepo } from "../test/fixtures.ts";
import { recordRun, type Spending } from "./spending.ts";
import type { UsageAlert } from "../types.ts";

const shared = sharedRepoAndCube();

const CAPS = { fairUseUsd: 100, ceilingUsd: 300 };
const MONTH = "2026-11";

/** A ledger already holding `spentUsd` this month, which reads a conversation's rows a moment late. */
async function slowLedger(spentUsd: number): Promise<UsageLedger> {
  const ledger = memoryLedger();
  await ledger.add({
    at: "2026-11-02T10:00:00.000Z",
    month: MONTH,
    person: "maya@acme.com",
    surface: "chat",
    conversation: "earlier",
    model: "fireworks/deepseek-v4",
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: spentUsd,
  });
  return {
    ...ledger,
    // Waiting after the read lets another record read and write before this one writes.
    conversation: async (conversation) => {
      const rows = await ledger.conversation(conversation);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return rows;
    },
  };
}

function spendingOver(ledger: UsageLedger, alerts: UsageAlert[]): Spending {
  return {
    ledger,
    contextOf: async () => Promise.resolve({ timezone: "America/New_York", caps: CAPS }),
    clientOf: async () => Promise.resolve({ timezone: "America/New_York", caps: CAPS }),
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    onAlert: (alert) => alerts.push(alert),
  };
}

/** A run that ended in its own conversation, costing `costUsd`. */
function ended(conversation: string, costUsd: number) {
  const bucket = { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: costUsd } };
  return {
    conversation,
    person: "sam@acme.com",
    usage: { models: { "fireworks/deepseek-v4": bucket }, tools: {} },
  };
}

describe("runs in two conversations recorded at once", () => {
  it("alert once when together they cross a line neither crosses alone", async () => {
    const alerts: UsageAlert[] = [];
    const spending = spendingOver(await slowLedger(70), alerts);
    await Promise.all([recordRun(spending, ended("c-1", 5)), recordRun(spending, ended("c-2", 5))]);
    expect(alerts.map(({ alert, spentUsd }) => [alert, spentUsd])).toEqual([["fair_use_80", 80]]);
  });

  it("alert once when each would cross the same line alone", async () => {
    const alerts: UsageAlert[] = [];
    const spending = spendingOver(await slowLedger(70), alerts);
    await Promise.all([
      recordRun(spending, ended("c-1", 15)),
      recordRun(spending, ended("c-2", 15)),
    ]);
    expect(alerts.map(({ alert }) => alert)).toEqual(["fair_use_80", "fair_use_100"]);
  });
});

describe("a run whose person has left access.yaml", () => {
  it("is still written, and its spend still alerts on the client's caps", async () => {
    const alerts: UsageAlert[] = [];
    const ledger = memoryLedger();
    const gone = new Error("sam@acme.com isn't listed in access.yaml, so they can't use Dipper.");
    const spending: Spending = {
      ...spendingOver(ledger, alerts),
      contextOf: async () => Promise.reject(gone),
    };
    await recordRun(spending, ended("c-1", 85));
    expect(ledger.runs()).toMatchObject([{ person: "sam@acme.com", month: MONTH, costUsd: 85 }]);
    expect(alerts.map(({ alert }) => alert)).toEqual(["fair_use_80"]);
  });

  it("is recorded when the agent opens, and isn't looked for again", async () => {
    const repoDir = await testRepo();
    const file = join(await mkdtemp(join(tmpdir(), "dipper-agent-usage-")), "pi.sqlite");
    const options = { repoDir, apiUrl: shared.cube.apiUrl, file };
    // No ledger stands in for a process that stopped before it wrote the run's row.
    const first = await testAgent({
      ...options,
      responses: [fauxAssistantMessage("Net revenue was flat.")],
    });
    const { id } = await first.agent.create("priya@acme.com");
    await first.agent.send("priya@acme.com", id, { text: "How was revenue?" });
    await first.agent.idle("priya@acme.com", id);
    await first.agent.close();

    // An admin takes Priya out of access.yaml before the agent opens again.
    const access = await readFile(join(repoDir, "access.yaml"), "utf8");
    const without = access.split("\n").filter((line) => !line.includes("priya@acme.com"));
    await writeFile(join(repoDir, "access.yaml"), without.join("\n"));

    // A ledger that outlasts the process, as the stack's Postgres does.
    const ledger = { ...memoryLedger(), lasts: true };
    const second = await testAgent({ ...options, ledger });
    await eventually(() => {
      expect(ledger.runs()).toMatchObject([{ person: "priya@acme.com", conversation: id }]);
    });
    await second.agent.close();

    // The conversation's mark was cleared, so opening again reads nothing of it.
    const read: string[] = [];
    const counting: UsageLedger = {
      ...ledger,
      conversation: async (conversation) => {
        read.push(conversation);
        return ledger.conversation(conversation);
      },
    };
    const third = await testAgent({ ...options, ledger: counting });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await third.agent.close();
    expect(read).toEqual([]);
  });
});

describe("a conversation from before a restart, over a ledger in memory", () => {
  it("counts only the use of runs after the restart, as the old rows went with the process", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "dipper-agent-usage-")), "pi.sqlite");
    const options = { repoDir: shared.repoDir, apiUrl: shared.cube.apiUrl, file };
    const before = memoryLedger();
    const first = await testAgent({
      ...options,
      ledger: before,
      responses: [fauxAssistantMessage("Net revenue was flat.")],
    });
    const { id } = await first.agent.create("sam@acme.com");
    await first.agent.send("sam@acme.com", id, { text: "How was revenue?" });
    await first.agent.idle("sam@acme.com", id);
    await eventually(() => {
      expect(before.runs()).toHaveLength(1);
    });
    const firstRun = await first.agent.usage("sam@acme.com", id);
    await first.agent.close();

    const after = memoryLedger();
    const second = await testAgent({
      ...options,
      ledger: after,
      responses: [fauxAssistantMessage("Orders were up.")],
    });
    await second.agent.send("sam@acme.com", id, { text: "And orders?" });
    await second.agent.idle("sam@acme.com", id);
    await eventually(() => {
      expect(after.runs()).toHaveLength(1);
    });
    const both = await second.agent.usage("sam@acme.com", id);
    await second.agent.close();
    expect(firstRun.inputTokens).toBeGreaterThan(0);
    expect(after.runs()[0]?.inputTokens).toBe(both.inputTokens - firstRun.inputTokens);
  });
});
