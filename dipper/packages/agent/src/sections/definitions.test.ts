// How a chat answers about a word the company uses (concept/business-context.md): the rules the AI
// model is sent, and a note that defines the word found, opened and read in the same turn.
import { contextFor, fieldsOf, fixtureRepo, memoryStores, runCommand } from "@dipper/core";
import type { JsonObject } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { expect, it, onTestFinished } from "bun:test";
import { testAgent } from "../test/fixtures.ts";
import { notesInMemory, type Stores } from "../test/notes.ts";

const SAM = "sam@acme.com";
const MEANING = "A shop that sells our tents on its own shelves.";

/** A workspace with one published note that says what a stockist is. */
async function workspace() {
  const repoDir = await fixtureRepo();
  const stores: Stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes: notesInMemory(new Map()),
  };
  const config = {
    repoDir,
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    auth: { secret: "s".repeat(32) },
  };
  const as = async (email: string, surface: Parameters<typeof contextFor>[2] = { name: "chat" }) =>
    contextFor(config, email, surface, { stores });
  const maya = await as("maya@acme.com", { name: "cli", via: "process", scope: "write" });
  const ran = async (name: string, input: object) => {
    const reply = await runCommand(name, input, maya);
    expect(reply).toMatchObject({ ok: true });
    return fieldsOf(reply.ok ? reply.result : {});
  };
  await ran("subject.initialize", {});
  const draft = await ran("note.create", {
    title: "Stockist",
    aliases: ["Retail partner"],
    text: MEANING,
  });
  const note = { id: String(draft.get("id")), revision: String(draft.get("revision")) };
  await ran("note.publish", note);
  return { repoDir, as, note };
}

it("finds what a word means from another name for it, and reads the rules for answering", async () => {
  const { repoDir, as, note } = await workspace();
  const sent: string[] = [];
  const step =
    (tool: string, input: JsonObject): FauxResponseStep =>
    (context) => {
      sent.push(JSON.stringify(context));
      return fauxAssistantMessage(fauxToolCall(tool, input), { stopReason: "toolUse" });
    };
  const { agent } = await testAgent({
    repoDir,
    apiUrl: "http://127.0.0.1:1",
    captureContext: as,
    responses: [
      step("context_search", { grep: ["-iF", "retail partner"] }),
      step("context_get", { id: `note:${note.id}`, revision: note.revision }),
      (context) => {
        sent.push(JSON.stringify(context));
        return fauxAssistantMessage("A stockist sells our tents. Dipper doesn't count them.");
      },
    ],
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(SAM);
  await agent.send(SAM, id, { text: "How many retail partners do we have?" });
  await agent.idle(SAM, id);

  const [first = "", found = "", opened = ""] = sent;
  expect(first).toContain("What a word means, and whether it is measured:");
  expect(first).toContain("Never answer with a similar metric as if it were the same.");
  expect(first).not.toMatch(/\bterm\.(?:list|preview|publish|remove)\b/u);
  // Nothing includes the note on its own: the search is what finds it.
  expect(first).not.toContain(MEANING);
  expect(found).toContain(`note:${note.id}`);
  expect(opened).toContain(MEANING);
});
