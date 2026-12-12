// AI model spend: each run's own use in the usage ledger, the ceiling that stops new runs, and the
// alerts at 80% and 100% of fair use (concept/models-and-usage.md).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryLedger, type LedgerRun } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { testAgent } from "../test/fixtures.ts";
import { openAgent } from "../index.ts";
import { recordRun, UsageCeilingReached, type Spending } from "./spending.ts";
import type { UsageAlert } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "Sam@Acme.com";
const CAPS = { fairUseUsd: 50, ceilingUsd: 150 };

function costOf(runs: readonly LedgerRun[]): number {
  return runs.reduce((sum, { costUsd }) => sum + costUsd, 0);
}

describe("the usage ledger", () => {
  it("gets one row per run with the run's own use, never the conversation's total", async () => {
    const ledger = memoryLedger();
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      ledger,
      responses: [fauxAssistantMessage("First answer."), fauxAssistantMessage("Second answer.")],
    });
    const { id } = await agent.create(SAM);
    await agent.send(SAM, id, { text: "What sold best last week?" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(ledger.runs()).toHaveLength(1);
    });
    const afterFirst = await agent.usage(SAM, id);
    await agent.send(SAM, id, { text: "And the week before?" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(ledger.runs()).toHaveLength(2);
    });
    const total = await agent.usage(SAM, id);
    const [first, second] = ledger.runs();
    expect(first).toEqual({
      at: "2026-11-18T14:00:00.000Z",
      month: "2026-11",
      person: "sam@acme.com",
      surface: "chat",
      conversation: id,
      model: "faux/faux-1",
      inputTokens: afterFirst.inputTokens,
      outputTokens: afterFirst.outputTokens,
      cacheReadTokens: afterFirst.cacheReadTokens,
      cacheWriteTokens: afterFirst.cacheWriteTokens,
      costUsd: afterFirst.costUsd,
    });
    // The faux AI model's answers cost nothing, so its tokens show the difference.
    expect(afterFirst.inputTokens).toBeGreaterThan(0);
    expect(second?.inputTokens).toBe(total.inputTokens - afterFirst.inputTokens);
    expect(second?.outputTokens).toBe(total.outputTokens - afterFirst.outputTokens);
    expect(second?.inputTokens).toBeGreaterThan(0);
    expect(costOf(ledger.runs())).toBeCloseTo(total.costUsd, 10);
    await agent.close();
  });
});

describe("a run that can't be recorded", () => {
  it("goes to the host's error handler, and nothing is thrown", async () => {
    const down = new Error("The database is down.");
    const ledger = { ...memoryLedger(), conversation: async () => Promise.reject(down) };
    const errors: unknown[] = [];
    const config = {
      repoDir: shared.repoDir,
      cube: { apiUrl: shared.cube.apiUrl, secret: "test" },
    };
    // No provider is named faux here, so the run ends at once, and recording it comes next.
    const agent = await openAgent(config, {
      model: "faux/faux-1",
      ledger,
      onError: (error) => errors.push(error),
    });
    const { id } = await agent.create(SAM);
    await agent.send(SAM, id, { text: "What sold best last week?" });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(errors).toEqual([down]);
    });
    await agent.close();
  });
});

describe("use the last process never recorded", () => {
  it("is recorded when the agent opens, in the month of the conversation's last message", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "dipper-agent-usage-")), "pi.sqlite");
    // No ledger stands in for a process that stopped before it wrote the run's row.
    const first = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      file,
      now: "2026-10-31T22:00:00.000Z",
      responses: [fauxAssistantMessage("Net revenue was flat.")],
    });
    const { id } = await first.agent.create(SAM);
    await first.agent.send(SAM, id, { text: "How was revenue?" });
    await first.agent.idle(SAM, id);
    const { costUsd } = await first.agent.usage(SAM, id);
    await first.agent.close();

    // A ledger that outlasts the process, as the stack's Postgres does. One in memory starts
    // again with the process, so it counts what came before as already booked.
    const ledger = { ...memoryLedger(), lasts: true };
    const second = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      file,
      ledger,
    });
    await eventually(() => {
      expect(ledger.runs()).toHaveLength(1);
    });
    expect(ledger.runs()[0]).toMatchObject({
      at: "2026-10-31T22:00:00.000Z",
      month: "2026-10",
      person: "sam@acme.com",
      conversation: id,
      costUsd,
    });
    await second.agent.close();

    // What the ledger already holds isn't written again.
    const third = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      file,
      ledger,
    });
    await third.agent.idle(SAM, id);
    await third.agent.close();
    expect(ledger.runs()).toHaveLength(1);
  });

  it("reads only the conversations whose use may be missing, not every one", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "dipper-agent-usage-")), "pi.sqlite");
    const ledger = memoryLedger();
    const first = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      file,
      ledger,
      responses: [fauxAssistantMessage("Net revenue was flat.")],
    });
    const { id } = await first.agent.create(SAM);
    await first.agent.send(SAM, id, { text: "How was revenue?" });
    await first.agent.idle(SAM, id);
    await eventually(() => {
      expect(ledger.runs()).toHaveLength(1);
    });
    await first.agent.close();

    // Its use is in the ledger, so opening again reads nothing of it.
    const read: string[] = [];
    const counting = {
      ...ledger,
      conversation: async (conversation: string) => {
        read.push(conversation);
        return ledger.conversation(conversation);
      },
    };
    const second = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      file,
      ledger: counting,
    });
    await second.agent.idle(SAM, id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await second.agent.close();
    expect(read).toEqual([]);
  });
});

describe("the ceiling", () => {
  it("refuses a new message in plain words once the month's spend reaches it", async () => {
    const ledger = memoryLedger();
    await ledger.add({
      at: "2026-11-02T10:00:00.000Z",
      month: "2026-11",
      person: "maya@acme.com",
      surface: "chat",
      conversation: "elsewhere",
      model: "faux/faux-1",
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 150,
    });
    const { agent } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      ledger,
      caps: CAPS,
      responses: [fauxAssistantMessage("Never sent.")],
    });
    const { id } = await agent.create(SAM);
    const refused = agent.send(SAM, id, { text: "What sold best last week?" });
    expect(await rejectionOf(refused)).toBeInstanceOf(UsageCeilingReached);
    expect((await rejectionOf(refused)).message).toMatch(/reached its ceiling, so.*next month/);
    expect((await rejectionOf(refused)).message).not.toMatch(/150/);
    expect(await agent.get(SAM, id)).toMatchObject({ history: [] });
    await agent.close();
  });
});

/** pi.usage with one AI model's totals so far. */
function used(costUsd: number, tokens = 100) {
  const bucket = {
    input: tokens,
    output: tokens,
    cacheRead: 0,
    cacheWrite: 0,
    cost: { total: costUsd },
  };
  return { models: { "fireworks/deepseek-v4": bucket }, tools: {} };
}

describe("a run's rows", () => {
  const alerts: UsageAlert[] = [];
  const ledger = memoryLedger();
  const spending: Spending = {
    ledger,
    contextOf: async () => Promise.resolve({ timezone: "America/New_York", caps: CAPS }),
    clientOf: async () => Promise.resolve({ timezone: "America/New_York", caps: CAPS }),
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    onAlert: (alert) => alerts.push(alert),
  };
  const ended = (costUsd: number, tokens?: number) => ({
    conversation: "c-1",
    person: "sam@acme.com",
    usage: used(costUsd, tokens),
  });

  it("hold the cost since the conversation's last rows, and tell the host as fair use is crossed", async () => {
    await recordRun(spending, ended(30));
    expect(alerts).toEqual([]);
    await recordRun(spending, ended(42, 150));
    expect(ledger.runs().map(({ costUsd, inputTokens }) => [costUsd, inputTokens])).toEqual([
      [30, 100],
      [12, 50],
    ]);
    expect(alerts).toEqual([
      { alert: "fair_use_80", month: "2026-11", spentUsd: 42, fairUseUsd: 50, ceilingUsd: 150 },
    ]);
    await recordRun(spending, ended(160, 200));
    expect(alerts.map(({ alert }) => alert)).toEqual(["fair_use_80", "fair_use_100", "ceiling"]);
  });

  it("aren't written when nothing was used since the last ones", async () => {
    const before = ledger.runs().length;
    await recordRun(spending, ended(160, 200));
    expect(ledger.runs()).toHaveLength(before);
  });
});
