// Chat never asks a person to allow a change the connected Dagster refuses
// (docs/dagster-conventions.md#a-start-only-connection).
import { contextFor, fixtureRepo, REFRESH, startFakeCube, startOnlyDagster } from "@dipper/core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";

const DEV = "dev@acme.com";
const OFF = { load: REFRESH.job, schedule: REFRESH.schedule, on: false };
const RUN = "00000000-0000-4000-8000-000000000001";

const repoDir = await fixtureRepo();
const cube = await startFakeCube();
const service = await startOnlyDagster();
const config = { repoDir, cube: cube.cube, dagsterUrl: service.url };
const as = async () => contextFor(config, DEV, { name: "chat" });
afterAll(() => {
  cube.close();
  service.close();
});

/**
 * What the tool last answered the AI model with, and how many questions wait for the person. The
 * first call only reads the commands' rules, so the model makes it twice.
 */
async function answerTo(tool: string, args: JsonObject) {
  let seen: readonly Message[] = [];
  const call = () => fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" });
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: as,
    responses: [
      call(),
      call(),
      ({ messages }) => {
        seen = messages;
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  let asked: number | undefined;
  let question: string | undefined;
  try {
    const { id } = await agent.create(DEV);
    await agent.send(DEV, id, { text: "Sort out the reporting refresh." });
    await agent.idle(DEV, id);
    const open = (await agent.get(DEV, id))?.questions;
    asked = open?.length;
    question = open?.[0]?.questions[0]?.question;
  } finally {
    await agent.close();
  }
  const answers = seen.flatMap((m) => (m.role === "toolResult" ? [messageText(m.content)] : []));
  return { answer: answers.at(-1), asked, question };
}

const command = async (name: string, input: JsonObject) =>
  answerTo("run_command", { command: name, input });

it("asks before a start, which the connection allows, by the load's title", async () => {
  const loads = await (await as()).loads?.list();
  const title = loads?.find(({ name }) => name === REFRESH.job)?.title;
  expect(title).toBeString();
  expect(title).not.toBe(REFRESH.job);
  const { asked, question } = await command("load.start", { load: REFRESH.job });
  expect(asked).toBe(1);
  expect(question).toBe(`Start the load ${String(title)}?`);
});

it("says why instead of asking to switch the schedule or cancel a run", async () => {
  const { loads } = await as();
  await loads?.start({ load: REFRESH.job, settings: {}, tags: {} });

  const switched = await command("load.schedule", OFF);
  expect(switched.answer).toContain(`doesn't let Dipper change ${REFRESH.schedule}`);
  expect(switched.asked).toBe(0);

  const canceled = await command("run.cancel", { run: RUN });
  expect(canceled.answer).toContain(`doesn't let Dipper cancel runs of ${REFRESH.job}`);
  expect(canceled.asked).toBe(0);

  expect(service.mutations).toEqual(["Start"]);
});

it("asks about no change in a list that holds a refused one", async () => {
  const calls = [
    { command: "load.schedule", input: OFF },
    { command: "load.schedule", input: { ...OFF, on: true } },
  ];
  const refused = await answerTo("ask_together", { calls });
  expect(refused.answer).toContain(`doesn't let Dipper change ${REFRESH.schedule}`);
  expect(refused.asked).toBe(0);
});
