// The calibration exchanges are readable, cover both outcomes, and only use commands a judge may
// let run unasked, so a wrong answer from Jev on one of them is one that would matter in the chat.
import { AUTO_ALLOW_POLICY } from "@dipper/core";
import { expect, it } from "bun:test";
import { readExchanges } from "./exchanges.ts";

it("holds made-up exchanges of both kinds, each on a command a judge may allow", async () => {
  const exchanges = await readExchanges();
  expect(exchanges.length).toBeGreaterThanOrEqual(20);
  expect(new Set(exchanges.map(({ expect: wanted }) => wanted))).toEqual(new Set(["allow", "ask"]));
  expect(new Set(exchanges.map(({ name }) => name)).size).toBe(exchanges.length);
  const others = exchanges.filter(({ command }) => AUTO_ALLOW_POLICY[command] !== "judge");
  expect(others.map(({ name }) => name)).toEqual([]);
});
