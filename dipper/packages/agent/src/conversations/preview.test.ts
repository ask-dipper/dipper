import { expect, it } from "bun:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { testAgent } from "../test/fixtures.ts";

it("keeps only the opening of an unread reply in its owner's conversation list", async () => {
  const { agent } = await testAgent({
    repoDir: "fixtures/client",
    apiUrl: "http://localhost",
    responses: [fauxAssistantMessage(`Orders rose.\n\n${"The second sentence. ".repeat(20)}`)],
  });
  const person = "maya@acme.com";
  try {
    const { id } = await agent.create(person);
    await agent.send(person, id, { text: "What changed?" });
    await agent.idle(person, id);
    await eventually(async () => {
      const [reply] = await agent.list(person);
      expect(reply?.unread).toBe(true);
      expect(reply?.preview).toHaveLength(160);
      expect(reply?.preview).toMatch(/^Orders rose\. The second sentence\..*…$/);
    });
    expect(await agent.list("sam@acme.com")).toEqual([]);
    await agent.read(person, id);
    const [read] = await agent.list(person);
    expect(read?.unread).toBe(false);
    expect(read).not.toHaveProperty("preview");
  } finally {
    await agent.close();
  }
});
