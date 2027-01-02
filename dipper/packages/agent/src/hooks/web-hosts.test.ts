// A new website waits for the person's yes, whichever command would open it
// (concept/agent-runtime.md#untrusted-content).
import { fixtureRepo, type WebReader } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { MAYA, open, Sent, Started, Waited } from "../test/conversation.ts";

const calls = (command: string, input: Parameters<typeof fauxToolCall>[1][string]) =>
  fauxAssistantMessage(fauxToolCall("run_command", { command, input }), { stopReason: "toolUse" });

it.each([
  ["web.read", { url: "https://shop.example/about" }],
  ["app.slides.images.fetch", { app: "deck", url: "https://shop.example/blanket.png" }],
] as const)("asks before %s opens a new website", async (command, input) => {
  const opened: string[] = [];
  const web: WebReader = {
    read: async (url) => {
      opened.push(url);
      return Promise.resolve({ url, text: "About us." });
    },
    picture: async (url) => {
      opened.push(url);
      return Promise.resolve(Buffer.from(""));
    },
  };
  const session = await open({
    responses: [calls("command.describe", { name: command }), calls(command, input)],
    web,
    repoDir: await fixtureRepo(),
  });
  const { id: conversation } = await session.run("conversation.create", {}, Started);
  await session.run("conversation.send", { conversation, text: "Use our site." }, Sent);
  await session.run("conversation.wait", { conversation }, Waited);
  expect((await session.agent.get(MAYA, conversation))?.questions).toMatchObject([
    {
      kind: "host",
      questions: [
        {
          question: "Let Dipper read pages and pictures from shop.example in this conversation?",
        },
      ],
    },
  ]);
  expect(opened).toEqual([]);
});
