// Dipper's reply to a comment on a deck posts without a question, unless it names someone
// (concept/commands.md).
import {
  authorIn,
  memoryAppDrafts,
  memoryStores,
  repoWithModel,
  resetCube,
  resultOf,
  runCommand,
  startFakeCube,
  type Context,
} from "@dipper/core";
import type { JsonObject } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeEach, expect, it } from "bun:test";
import { testAgent } from "../test/fixtures.ts";

const OMAR = "omar@acme.com";
const DECK = "review";
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

let author: Context;
let thread: string;

/** Runs it as Omar in the web app, as a person does by hand. */
const run = async (command: string, input: object): Promise<string> =>
  JSON.stringify(
    resultOf(
      await runCommand(command, input, { ...author, surface: { name: "web", via: "session" } }),
    ),
  );

beforeEach(async () => {
  resetCube(cube);
  const repoDir = await repoWithModel();
  const stores = memoryStores((error) => {
    throw error;
  });
  author = {
    ...authorIn(cube, OMAR, repoDir),
    ...stores,
    drafts: memoryAppDrafts(),
    surface: { name: "chat" },
  };
  await run("app.create", { app: DECK, title: "Review", kind: "slides" });
  await run("draft.publish", { kind: "app", name: DECK, version: 1 });
  const anchor = { kind: "element", slideId: "s1", elementId: "s1_title" };
  const added = await run("app.slides.comments.add", { app: DECK, anchor, text: "Shorter?" });
  thread = /"id":"([^"]+)"/u.exec(added)?.[1] ?? "";
});

/** How many questions wait once the agent makes the call, and the deck's comments then. */
async function after(args: JsonObject) {
  const call = () =>
    fauxAssistantMessage(fauxToolCall("run_command", args), { stopReason: "toolUse" });
  const { agent } = await testAgent({
    repoDir: author.repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: async () => Promise.resolve(author),
    // The first call only reads the command's rules.
    responses: [call(), call(), fauxAssistantMessage("Done.")],
  });
  try {
    const { id } = await agent.create(OMAR);
    await agent.send(OMAR, id, { text: "Address the comment." });
    await agent.idle(OMAR, id);
    const asked = (await agent.get(OMAR, id))?.questions.length;
    return { asked, comments: await run("app.slides.comments.list", { app: DECK }) };
  } finally {
    await agent.close();
  }
}

const reply = (text: string): JsonObject => ({
  command: "app.slides.comments.reply",
  input: { app: DECK, thread, text },
});

it("posts a reply that names nobody, with no decision model to ask", async () => {
  const { asked, comments } = await after(reply("Shortened the title."));
  expect(asked).toBe(0);
  expect(comments.split("Shortened the title.")).toHaveLength(2);
});

it("asks before a reply that names someone", async () => {
  const { asked, comments } = await after(reply(`Shortened it, @${OMAR}.`));
  expect(asked).toBe(1);
  expect(comments).not.toContain("Shortened it");
});

it("opens no question for a list of replies either", async () => {
  const { asked } = await after({ calls: [reply("One."), reply("Two.")] });
  expect(asked).toBe(0);
});
