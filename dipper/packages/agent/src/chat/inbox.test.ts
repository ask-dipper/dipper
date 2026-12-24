import { expect, onTestFinished, test } from "bun:test";
import { testAgent } from "../test/fixtures.ts";

test("alert notices share one private conversation and never start a model turn", async () => {
  const { agent, faux } = await testAgent({
    repoDir: "fixtures/client",
    apiUrl: "http://127.0.0.1:1",
  });
  onTestFinished(async () => agent.close());
  const owner = "sam@acme.com";
  const first = { title: "Orders", text: "Now true", requestId: "one" };
  const id = await agent.notice?.(owner, first);
  if (id === undefined) {
    throw new Error("No alert conversation");
  }
  const next = { ...first, text: "Cleared", requestId: "two", conversation: id };
  expect(await agent.notice?.(owner, next)).toBe(id);
  expect(await agent.notice?.(owner, next)).toBe(id);
  expect((await agent.get(owner, id))?.history).toMatchObject([
    { type: "dipper", text: "Now true" },
    { type: "dipper", text: "Cleared" },
  ]);
  expect(await agent.get("maya@acme.com", id)).toBeUndefined();
  expect(faux.state.callCount).toBe(0);
});
