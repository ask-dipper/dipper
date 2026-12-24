import { fixtureRepo } from "@dipper/core";
import type { JsonObject } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";

const MAYA = "maya@acme.com";

it("adds the rules of every set that one command.describe covers, once", async () => {
  const describe = (input: JsonObject) =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: "command.describe", input }), {
      stopReason: "toolUse",
    });
  let results: string[] = [];
  const { agent } = await testAgent({
    repoDir: await fixtureRepo(),
    apiUrl: "http://localhost:1",
    responses: [
      describe({ names: ["term.publish", "pin.add"] }),
      describe({ name: "term.publish" }),
      ({ messages }) => {
        results = messages.flatMap((m) =>
          m.role === "toolResult" ? [messageText(m.content)] : [],
        );
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id } = await agent.create(MAYA);
  await agent.send(MAYA, id, { text: "What do these take?" });
  await agent.idle(MAYA, id);
  await agent.close();
  const blocks = results.map((text) => text.match(/<set-rules set="[^"]+">/g)?.length ?? 0);
  expect(blocks).toEqual([2, 0]);
});
