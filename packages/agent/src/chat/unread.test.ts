// Replies that haven't been read (concept/chat.md#conversations), on the faux AI model.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { testAgent } from "../test/fixtures.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

it("marks a conversation unread once the agent replies, until its owner reads it", async () => {
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [fauxAssistantMessage("First."), fauxAssistantMessage("Second.")],
  });
  const { id, unread } = await agent.create(SAM);
  expect(unread).toBe(false);
  const listed = async () => (await agent.list(SAM)).map((each) => each.unread);

  await agent.send(SAM, id, { text: "One?" });
  await eventually(async () => {
    expect(await listed()).toEqual([true]);
  });
  expect(await agent.get(SAM, id)).toMatchObject({ unread: true });

  // Nobody else can read it for them.
  expect(await agent.read(MAYA, id)).toBe(false);
  expect(await listed()).toEqual([true]);
  expect(await agent.read(SAM, id)).toBe(true);
  expect(await listed()).toEqual([false]);
  expect(await agent.get(SAM, id)).toMatchObject({ unread: false });

  await agent.send(SAM, id, { text: "Two?" });
  await eventually(async () => {
    expect(await listed()).toEqual([true]);
  });
  await agent.close();
});

it("leaves a conversation deleted during its run gone", async () => {
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [fauxAssistantMessage("First.")],
  });
  const { id } = await agent.create(SAM);
  await agent.send(SAM, id, { text: "One?" });
  await agent.remove(SAM, id);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await agent.list(SAM)).toEqual([]);
  expect(await agent.read(SAM, id)).toBe(false);
  await agent.close();
});
