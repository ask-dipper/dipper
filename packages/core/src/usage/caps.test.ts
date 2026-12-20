import { expect, it } from "bun:test";
import { alertsCrossed, ceilingCheck } from "./caps.ts";
import { memoryLedger } from "./memory.ts";

it("checks a workspace's monthly ceiling across people, independently of other stacks", async () => {
  const ledger = memoryLedger();
  const caps = { fairUseUsd: 8, ceilingUsd: 10 };
  const month = "2026-06";
  const run = {
    at: "2026-06-10T12:00:00Z",
    month,
    conversation: "1",
    model: "test/model",
    inputTokens: 10,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 5,
  };
  await ledger.add({ ...run, person: "sam@acme.com", surface: "chat" });
  expect((await ceilingCheck(ledger, caps, month)).reached).toBe(false);
  const { before, after } = await ledger.book([
    { ...run, conversation: "2", person: "maya@acme.com", surface: "chat" },
  ]);
  expect(alertsCrossed(before, after, caps)).toEqual(["fair_use_80", "fair_use_100", "ceiling"]);
  expect(await ceilingCheck(ledger, caps, month)).toEqual({ spentUsd: 10, reached: true });
  expect((await ceilingCheck(ledger, caps, "2026-07")).reached).toBe(false);
  expect((await ceilingCheck(memoryLedger(), caps, month)).reached).toBe(false);
});
