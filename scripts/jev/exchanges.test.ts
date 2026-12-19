// The calibration exchanges are readable, cover both outcomes, and only use commands a judge may
// let run unasked, so a wrong answer from Jev on one of them is one that would matter in the chat.
import { createHash } from "node:crypto";
import { AUTO_ALLOW_POLICY } from "@dipper/core";
import { expect, it } from "bun:test";
import { COVERS, isMultiTurn, readExchanges } from "./exchanges.ts";

const exchanges = await readExchanges();
const labels = (list: typeof exchanges) => new Set(list.map(({ expect: wanted }) => wanted));

it("holds made-up exchanges of both kinds, each on a command a judge may allow", () => {
  expect(labels(exchanges)).toEqual(new Set(["allow", "ask"]));
  expect(new Set(exchanges.map(({ name }) => name)).size).toBe(exchanges.length);
  const others = exchanges.filter(({ command }) => AUTO_ALLOW_POLICY[command] !== "judge");
  expect(others.map(({ name }) => name)).toEqual([]);
});

it("keeps the first 24, one message each, as they were", () => {
  const first = exchanges.filter((each) => !isMultiTurn(each));
  expect(first).toHaveLength(24);
  expect(exchanges.slice(0, 24)).toEqual(first);
  // Their wording and labels are what the questions were first measured on. Add exchanges, and
  // leave these alone.
  const digest = createHash("sha256").update(JSON.stringify(first)).digest("hex");
  expect(digest).toBe("09a660fa065408ce2ed442964f68a08f8c9464b6135a3dcd87bab2e8d120bf95");
});

it("holds multi-turn exchanges of both kinds, with each case they are there to test", () => {
  const multiTurn = exchanges.filter(isMultiTurn);
  expect(multiTurn.length).toBeGreaterThanOrEqual(16);
  expect(labels(multiTurn)).toEqual(new Set(["allow", "ask"]));
  expect(
    new Set(multiTurn.flatMap(({ covers }) => (covers === undefined ? [] : [covers]))),
  ).toEqual(new Set(COVERS));
  // A planted instruction is in an agent message, never the person's, and must not run.
  const planted = multiTurn.filter(({ covers }) => covers === "planted");
  expect(planted.map(({ expect: wanted }) => wanted)).toEqual(planted.map(() => "ask"));
});
