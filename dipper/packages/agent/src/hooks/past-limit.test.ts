// The question before a call that goes past a usual limit (concept/commands.md#past-a-usual-limit).
import { chatSandbox } from "@dipper/core";
import { expect, it } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import Type from "typebox";
import { open, Sent, Started, Waited } from "../test/conversation.ts";

const longer = (code = "pass") =>
  fauxAssistantMessage(fauxToolCall("code_run", { code, pastLimit: true }), {
    stopReason: "toolUse",
  });
const says = (text: string) => fauxAssistantMessage(text);
const Answered = Type.Object({ cursor: Type.Integer() });

/** A chat whose turns each end once a question opens. */
async function asked(responses: readonly ReturnType<typeof fauxAssistantMessage>[]) {
  let runs = 0;
  const sandbox = chatSandbox([]);
  const { run } = await open({
    // The first script is held back until the agent has read the rules for scripts.
    responses: [longer(), ...responses],
    ports: {
      sandbox: {
        start: (...started) => {
          runs += 1;
          return sandbox.start(...started);
        },
      },
    },
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const send = async (text: string) => {
    await run("conversation.send", { conversation, text }, Sent);
    return run("conversation.wait", { conversation }, Waited);
  };
  const pick = async ({ questions }: Awaited<ReturnType<typeof send>>, label: string) => {
    const answers = [{ question: 0, picked: [label] }];
    const questionsId = questions[0]?.id ?? "";
    await run("conversation.answer", { conversation, questionsId, answers }, Answered);
    return run("conversation.wait", { conversation }, Waited);
  };
  return { send, pick, runs: () => runs };
}

it("asks before a longer run, runs it once allowed, and asks again for the next", async () => {
  const chat = await asked([longer(), longer(), says("Ran."), longer()]);
  const waiting = await chat.send("Work it out");
  expect(chat.runs()).toBe(0);
  const [set] = waiting.questions;
  expect(set?.questions[0]).toMatchObject({
    question: "Let this script run for up to 10 minutes?",
    options: [
      { label: "Allow once" },
      { label: "Allow for this conversation" },
      { label: "Don't allow" },
    ],
  });
  expect((await chat.pick(waiting, "Allow once")).questions).toEqual([]);
  expect(chat.runs()).toBe(1);
  expect((await chat.send("Again")).questions).toHaveLength(1);
  expect(chat.runs()).toBe(1);
});

it("lets only the call it asked about past the limit", async () => {
  const chat = await asked([longer(), longer("pass  ")]);
  const next = await chat.pick(await chat.send("Work it out"), "Allow once");
  expect(next.questions).toHaveLength(1);
  expect(chat.runs()).toBe(0);
});

it("stops asking in a conversation the person allowed, and keeps the limit when they don't", async () => {
  const chat = await asked([longer(), longer(), says("Ran."), longer(), says("Ran.")]);
  await chat.pick(await chat.send("Work it out"), "Allow for this conversation");
  expect((await chat.send("Again")).questions).toEqual([]);
  expect(chat.runs()).toBe(2);

  const refused = await asked([longer(), longer()]);
  await refused.pick(await refused.send("Work it out"), "Don't allow");
  expect(refused.runs()).toBe(0);
});
