// What the stores for MCP servers keep and forget. sql.stack.test.ts holds Postgres to the same.
import { expect, it } from "bun:test";
import { playMcpChoices, playKeychain } from "../test/store-scenarios.ts";
import { memoryMcpChoices } from "./choices.ts";
import { memoryKeychain } from "../keychain/store.ts";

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

it("removes sealed rows by server, by person, or both", async () => {
  const none = undefined;
  expect(await playKeychain(memoryKeychain())).toEqual({
    kept: ["sealed-again", "sealed-1", "sealed-2", "sealed-3", "sealed-4"],
    tokens: ["gmail sam@acme.com", "gorgias maya@acme.com", "gorgias sam@acme.com"],
    withoutClient: ["sealed-again", "sealed-1", "sealed-2", none, "sealed-4"],
    withoutSam: [none, none, "sealed-2", none, "sealed-4"],
    withoutServer: [none, none, none, none, "sealed-4"],
  });
});
