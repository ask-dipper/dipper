import { contextFor, fixtureRepo } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { testAgent } from "../test/fixtures.ts";

const MAYA = "maya@acme.com";

it("reads from a new host only once the person allows it, and asks again for another", async () => {
  const repoDir = await fixtureRepo();
  const config = { repoDir, cube: { apiUrl: "http://localhost:1", secret: "test" } };
  const fetched: string[] = [];
  const web = {
    read: async (url: string) => {
      fetched.push(url);
      return Promise.resolve({ url, text: "Prices went up." });
    },
  };
  const read = (url: string) =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: "web.read", input: { url } }), {
      stopReason: "toolUse",
    });
  const prices = "https://example.com/prices";
  const { agent } = await testAgent({
    repoDir,
    apiUrl: config.cube.apiUrl,
    captureContext: async (email) => contextFor(config, email, { name: "chat" }, { web }),
    responses: [read(prices), read(prices), read("https://other.example/prices")],
  });
  const { id } = await agent.create(MAYA);
  const cards = async () => (await agent.get(MAYA, id))?.questions ?? [];
  await agent.send(MAYA, id, { text: "Read the prices." });
  await agent.idle(MAYA, id);
  expect(fetched).toEqual([]);
  const [asked] = await cards();
  expect(asked).toMatchObject({ kind: "host" });

  await agent.answer(MAYA, id, asked?.id ?? "", [{ question: 0, picked: ["Allow"] }]);
  await agent.idle(MAYA, id);
  expect(fetched).toEqual([prices]);
  expect((await cards()).map(({ questions }) => questions[0]?.question)).toEqual([
    "Let Dipper read pages from other.example in this conversation?",
  ]);
  await agent.close();
});
