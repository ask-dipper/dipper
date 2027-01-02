// A run_command batch of model changes that the person may not make opens no question.
import { fixtureRepo, startFakeCube } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";

const VIEWER = "sam@acme.com";
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

it("says who can't add joins instead of asking them to allow it", async () => {
  let seen: readonly Message[] = [];
  const calls = ["products", "customers"].map((to) => ({
    command: "cube.join.add",
    input: { cube: "orders", to },
  }));
  const { agent } = await testAgent({
    repoDir: await fixtureRepo(),
    apiUrl: cube.cube.apiUrl,
    responses: [
      fauxAssistantMessage(fauxToolCall("run_command", { calls }), { stopReason: "toolUse" }),
      ({ messages }) => {
        seen = messages;
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  try {
    const { id } = await agent.create(VIEWER);
    await agent.send(VIEWER, id, { text: "Join orders to products and customers." });
    await agent.idle(VIEWER, id);
    expect((await agent.get(VIEWER, id))?.questions).toEqual([]);
  } finally {
    await agent.close();
  }
  const told = seen.flatMap((m) => (m.role === "toolResult" ? [messageText(m.content)] : []));
  expect(told.join("\n")).toContain("The person can't run cube.join.add.");
});
