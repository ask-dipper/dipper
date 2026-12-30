// The AI summary of a question about a write (concept/commands.md): the question opens and can be
// answered without it, and it never changes the call the person allows.
import { contextFor, fixtureRepo, memoryLedger, startFakeCube } from "@dipper/core";
import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it, onTestFinished } from "bun:test";
import type { AgentEvent } from "../browser.ts";
import { testAgent } from "../test/fixtures.ts";

const MAYA = "maya@acme.com";
const repoDir = await fixtureRepo();
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const TEXT = "Acme sells blankets to families in the north. ".repeat(12);

/** A chat in which Dipper asks to publish an event, and a summary the test lets go. */
async function asking() {
  const summary = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
  const publish = fauxToolCall("run_command", {
    command: "event.publish",
    input: {
      id: "acme",
      type: "launch",
      title: "Acme opens",
      dates: { start: "2026-11-10" },
      text: TEXT,
    },
  });
  const turns = [
    // The first call only gets the command set's rules back.
    fauxAssistantMessage(publish, { stopReason: "toolUse" }),
    fauxAssistantMessage(publish, { stopReason: "toolUse" }),
    fauxAssistantMessage("I asked you."),
  ];
  const step: FauxResponseStep = async (context) =>
    JSON.stringify(context).includes("about to allow or refuse")
      ? summary.promise
      : (turns.shift() ?? fauxAssistantMessage("Done."));
  const config = { repoDir, cube: { apiUrl: cube.cube.apiUrl, secret: "test" } };
  const ledger = memoryLedger();
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    responses: Array.from({ length: 8 }, () => step),
    captureContext: async (email) => ({
      ...(await contextFor(config, email, { name: "chat" })),
      ledger,
    }),
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(MAYA, { approval: "manual" });
  const events: AgentEvent[] = [];
  const opened = Promise.withResolvers<Extract<AgentEvent, { type: "questions" }>>();
  const summed = Promise.withResolvers<Extract<AgentEvent, { type: "question_summary" }>>();
  const stop = await agent.watch(MAYA, id, (event) => {
    events.push(event);
    if (event.type === "questions") {
      opened.resolve(event);
    }
    if (event.type === "question_summary") {
      summed.resolve(event);
    }
  });
  onTestFinished(stop);
  await agent.send(MAYA, id, { text: "Describe us as a blanket company." });
  const open = await opened.promise;
  return { agent, id, open, events, summed: summed.promise, write: summary.resolve };
}

const answered = (summary: string) =>
  fauxAssistantMessage(
    fauxToolCall("answer", { rows: [{ row: 1, result: summary, also: null }] }),
    {
      stopReason: "toolUse",
    },
  );

it("asks at once, and adds the summary when it is written", async () => {
  const { agent, id, open, summed, write } = await asking();
  expect(open.questions[0]).toMatchObject({ summary: null });
  expect(open.questions[0]?.details).toContain(TEXT.trim());
  write(answered("Every chat will describe Acme as a blanket company."));
  expect(await summed).toMatchObject({
    id: open.id,
    summary: "Every chat will describe Acme as a blanket company.",
  });
  const { questions = [] } = (await agent.get(MAYA, id)) ?? {};
  const { summary, ...rest } = questions[0]?.questions[0] ?? {};
  const { summary: _none, ...asked } = open.questions[0] ?? {};
  expect(summary).toContain("blanket company");
  expect(rest).toEqual(asked);
});

it("takes an answer before the summary, which then changes nothing", async () => {
  const { agent, id, open, events, write } = await asking();
  await agent.idle(MAYA, id);
  const picked = [{ question: 0, picked: ["Don't allow"] }];
  expect(await agent.answer(MAYA, id, open.id, picked)).toMatchObject({ ok: true });
  write(answered("Too late."));
  await agent.idle(MAYA, id);
  expect(events.filter(({ type }) => type === "question_summary")).toEqual([]);
  expect((await agent.get(MAYA, id))?.questions).toEqual([]);
});

it("takes the summary's place away when the model gives none", async () => {
  const { open, summed, write } = await asking();
  write(fauxAssistantMessage("", { stopReason: "error", errorMessage: "Down" }));
  expect(await summed).toEqual({ type: "question_summary", id: open.id });
});
