// What the stores for MCP servers keep and forget. sql.stack.test.ts holds Postgres to the same.
import { expect, it } from "bun:test";
import { playMcpChoices, playMcpVault } from "../db/scenarios.ts";
import { memoryMcpChoices } from "./choices.ts";
import { memoryMcpVault } from "./vault.ts";

it("forgets everyone's settings for a removed server, and no other server's", async () => {
  const uses = { reads: "allow", changes: "never", tools: {} };
  expect(await playMcpChoices(memoryMcpChoices())).toEqual({
    before: [
      ["gmail", uses],
      ["gorgias", { reads: "ask", changes: "never", tools: { reply_ticket: "ask" } }],
    ],
    sam: [["gmail", uses]],
    maya: [],
  });
});

it("removes sealed rows by server, by person, or both, and replaces only one it has", async () => {
  const none = undefined;
  expect(await playMcpVault(memoryMcpVault())).toEqual({
    kept: ["sealed-again", "sealed-anew", "sealed-2", "sealed-3", "sealed-4"],
    withoutClient: ["sealed-again", "sealed-anew", "sealed-2", none, "sealed-4"],
    withoutSam: [none, none, "sealed-2", none, "sealed-4"],
    withoutServer: [none, none, none, none, "sealed-4"],
  });
});
