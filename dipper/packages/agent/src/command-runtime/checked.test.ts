// What Dipper adds to the result of a change to a slide deck, which is saved live: the problems on its slides.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fixtureRepo, memoryAppDrafts } from "@dipper/core";
import type { JsonObject } from "@earendil-works/pi-ai";
import { expect, it } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { open, Sent, Started, Waited } from "../test/conversation.ts";

it("tells the AI model what looks wrong on a deck's slides after it edits one", async () => {
  const create = { app: "review", title: "October review", kind: "slides" };
  const element = {
    ...{ id: "aside", kind: "text", content: "Far too many words for a box this small" },
    at: { x: 4, y: 4, w: 40, h: 20, z: 9 },
  };
  const edit = { app: "review", ops: [{ op: "slide.element.add", slide: "s1", element }] };
  const call = (command: string, input: JsonObject) =>
    fauxAssistantMessage(fauxToolCall("run_command", { command, input }), {
      stopReason: "toolUse",
    });
  let results: string[] = [];
  const repoDir = await fixtureRepo();
  const { run } = await open({
    repoDir,
    ports: { drafts: memoryAppDrafts() },
    responses: [
      // The first call brings the rules for apps back, in place of running.
      call("app.create", create),
      call("app.create", create),
      call("app.edit", edit),
      ({ messages }) => {
        results = messages.flatMap((message) =>
          message.role === "toolResult"
            ? message.content.flatMap((item) => (item.type === "text" ? [item.text] : []))
            : [],
        );
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "Make a deck" }, Sent);
  await run("conversation.wait", { conversation }, Waited);
  const told = results.join("\n");
  expect(told).toContain('"check":{"components":[],"slides":[]}');
  expect(told).toContain('"elementId":"aside"');
  expect(told).toContain('"code":"text_overflow"');
  // No question, no draft and no publish: the deck is saved for everyone who can open it.
  expect(told).toContain('"live":true');
  expect(await readFile(join(repoDir, "apps/review/app.yaml"), "utf8")).toContain("id: aside");
});
