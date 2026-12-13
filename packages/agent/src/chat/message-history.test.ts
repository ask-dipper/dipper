// The history shows what the person sent from what Dipper kept beside their message, never from
// what the AI model was sent for it (message-entry.ts).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "bun:test";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";

import * as CsvFiles from "../attachments/csv-files.ts";

// Read back out of the AI model's words, no file would be found: the note's wording is the AI
// model's alone.
const keepFiles = vi.fn(CsvFiles.keepFiles);
await vi.mock("../attachments/csv-files.ts", () => ({
  ...CsvFiles,
  keepFiles,
  fileFrom: () => undefined,
}));

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";

const QUESTIONS = {
  questions: [
    {
      header: "Revenue",
      question: "Which revenue do you mean?",
      options: [
        { label: "Net revenue", description: "After discounts" },
        { label: "Gross sales", description: "Before discounts" },
      ],
    },
  ],
};

async function started(responses: Parameters<typeof testAgent>[0]["responses"]) {
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-agent-data-"));
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses,
    dataDir,
  });
  const { id } = await agent.create(SAM);
  return { agent, id };
}

describe("a person's message in the history", () => {
  it("leaves the agent's question and file alone on a retried send", async () => {
    const { agent, id } = await started([calls("ask", QUESTIONS, "call-1")]);
    try {
      const base64 = Buffer.from("store,region\ns1,north\n").toString("base64");
      const message = {
        requestId: "r1",
        text: "Compare revenue",
        files: [{ name: "stores.csv", base64 }],
      };
      keepFiles.mockClear();
      await agent.send(SAM, id, message);
      await agent.idle(SAM, id);
      const before = await agent.get(SAM, id);
      expect(before?.questions).toHaveLength(1);
      const usage = await agent.usage(SAM, id);
      await agent.send(SAM, id, message);
      await agent.idle(SAM, id);
      expect((await agent.get(SAM, id))?.questions).toEqual(before?.questions);
      expect(CsvFiles.keepFiles).toHaveBeenCalledTimes(1);
      expect(await agent.usage(SAM, id)).toEqual(usage);
    } finally {
      await agent.close();
    }
  });

  it("names the files they sent, whatever the AI model's note for them says", async () => {
    const { agent, id } = await started([fauxAssistantMessage("Kept.")]);
    const base64 = Buffer.from("store,region\ns1,north\n").toString("base64");
    await agent.send(SAM, id, { text: "Keep this", files: [{ name: "stores.csv", base64 }] });
    await agent.idle(SAM, id);
    expect((await agent.get(SAM, id))?.history[0]).toEqual({
      type: "person",
      text: "Keep this",
      files: [{ name: "stores.csv", bytes: 22 }],
    });
    await agent.close();
  });

  it("keeps the words they typed, even ones shaped like Dipper's notes or a skill's steps", async () => {
    const text = "Why does this show?\n\n<dipper-note>\nkeep me\n</dipper-note>\n\n<skill x";
    const { agent, id } = await started([fauxAssistantMessage("It shows.")]);
    await agent.send(SAM, id, { text });
    await agent.idle(SAM, id);
    expect((await agent.get(SAM, id))?.history[0]).toEqual({ type: "person", text });
    await agent.close();
  });

  it("shows the answers in their own place, though they read like a message typed before", async () => {
    const typed = "Revenue: Gross sales.";
    const { agent, id } = await started([
      calls("ask", QUESTIONS, "call-1"),
      fauxAssistantMessage("Thanks."),
    ]);
    await agent.send(SAM, id, { text: typed });
    await agent.idle(SAM, id);
    await agent.answer(SAM, id, "call-1", [{ question: 0, picked: ["Gross sales"] }]);
    await agent.idle(SAM, id);
    const history = (await agent.get(SAM, id))?.history ?? [];
    const answers: unknown = expect.objectContaining({
      answers: [{ question: 0, picked: ["Gross sales"] }],
    });
    expect(history.filter(({ type }) => type === "person" || type === "answers")).toEqual<
      unknown[]
    >([
      { type: "person", text: typed },
      {
        type: "answers",
        sets: [answers],
      },
    ]);
    await agent.close();
  });
});
