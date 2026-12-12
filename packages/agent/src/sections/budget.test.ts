// The prompt's size (concept/agent-runtime.md#how-the-agent-sees-commands): what an editor's first
// message sends the AI model before the message itself, every section and every tool's
// declaration, stays under 10,000 tokens. A token is taken as four characters, a little more than
// the AI models Dipper runs on count for this text, so the measure errs on the safe side.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { testAgent } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";

const MOST_TOKENS = 10_000;
const CHARACTERS_PER_TOKEN = 4;

const shared = sharedRepoAndCube();

/** The prompt sections' text and the tools' declarations the person's first message is sent with. */
async function promptOf(email: string): Promise<{ sections: string; tools: string }> {
  let sent: unknown;
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: [
      (context) => {
        sent = context.messages.find((message) => message.role === "system");
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id } = await agent.create(email);
  await agent.send(email, id, { text: "Hi" });
  await agent.idle(email, id);
  await agent.close();
  const system = typeof sent === "object" && sent !== null ? sent : {};
  const sections = "sections" in system ? system.sections : {};
  const tools = "toolsAdded" in system ? system.toolsAdded : [];
  return {
    sections: Object.values(typeof sections === "object" && sections !== null ? sections : {})
      .map(String)
      .join("\n"),
    tools: JSON.stringify(tools),
  };
}

describe("the prompt", () => {
  it("costs an editor under 10,000 tokens, tools included", async () => {
    const { sections, tools } = await promptOf("priya@acme.com");
    expect(sections.length).toBeGreaterThan(0);
    expect(tools.length).toBeGreaterThan(2);
    const tokens = Math.ceil((sections.length + tools.length) / CHARACTERS_PER_TOKEN);
    expect(tokens).toBeLessThan(MOST_TOKENS);
  });
});
