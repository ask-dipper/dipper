// A change the person allows in chat, from their answer to what the chat is told, and what the chat
// says when Dipper stops in between.
import { CommandError, memoryWork, runCommand, type UsageEvent } from "@dipper/core";
import { expect, it, spyOn } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { join } from "node:path";
import Type from "typebox";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { MAYA, open, Started, Sent, Waited } from "../test/conversation.ts";
import { runEach } from "../conversations/allowed-work.ts";
import { allowedAnswer } from "../conversations/write-answer.ts";

const PIN = { app: "weekly-sales" };
const asks = () => [
  fauxAssistantMessage(
    fauxToolCall("run_command", { command: "command.describe", input: { name: "pin.add" } }),
    { stopReason: "toolUse" },
  ),
  fauxAssistantMessage(fauxToolCall("run_command", { command: "pin.add", input: PIN }), {
    stopReason: "toolUse",
  }),
  fauxAssistantMessage("Noted."),
  fauxAssistantMessage("Noted again."),
];
const Pins = Type.Array(Type.Unknown());

/** A chat where Dipper has asked Maya to pin an app. */
async function asked({
  pinning,
  file,
  modelReady = () => true,
}: {
  readonly pinning?: () => Promise<void>;
  readonly file?: string;
  readonly modelReady?: () => boolean;
} = {}) {
  const session = await open({
    responses: asks(),
    modelReady,
    ...(file === undefined ? {} : { file }),
    ...(pinning === undefined ? {} : { pinning }),
  });
  const { run, stores, agent, context } = session;
  const events: UsageEvent[] = [];
  spyOn(stores.usage, "record").mockImplementation((event) => {
    events.push(event);
  });
  const { id: conversation } = await run("conversation.create", { approval: "manual" }, Started);
  await run("conversation.send", { conversation, text: "Pin weekly sales." }, Sent);
  const { questions } = await run("conversation.wait", { conversation }, Waited);
  const answer = async (picked: string, by = context) =>
    runCommand(
      "conversation.answer",
      {
        conversation,
        questionsId: questions[0]?.id ?? "",
        answers: [{ question: 0, picked: [picked] }],
      },
      by,
    );
  const told = async () => toldIn(agent, conversation);
  const pins = async () => (await run("pin.list", {}, Pins)).length;
  return { ...session, events, conversation, answer, told, pins };
}

/** The answers the chat was given, Dipper's replies to them, and its own lines. */
async function toldIn(
  agent: Awaited<ReturnType<typeof open>>["agent"],
  conversation: string,
): Promise<string[]> {
  await agent.idle(MAYA, conversation);
  const { history = [] } = (await agent.get(MAYA, conversation)) ?? {};
  return history.flatMap((item) => {
    if (item.type === "answers") {
      return item.sets.flatMap(({ answers }) => answers.flatMap(({ picked = [] }) => picked));
    }
    return item.type === "agent" || item.type === "dipper" ? [item.text] : [];
  });
}

it("runs what the person allowed once, tells the chat, and audits the decision and the change", async () => {
  const { answer, told, pins, events, context } = await asked();
  expect(await answer("Allow")).toMatchObject({ ok: true });
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
  const origin = events.find(({ command }) => command === "conversation.send")?.activity;
  expect(origin?.rootId).toBeDefined();
  expect(events.find(({ command }) => command === "pin.add")?.activity?.rootId).toBe(
    origin?.rootId,
  );
  expect((await context.audit?.list({}))?.map(({ command }) => command)).toContain(
    "conversation.answer",
  );
  expect(await answer("Allow")).toMatchObject({ ok: false });
  expect(await pins()).toBe(1);
});

it("runs nothing when the audit log can't record the decision, and still takes an answer", async () => {
  const { answer, context, pins } = await asked();
  expect(await answer("Allow", { ...context, audit: undefined })).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(await pins()).toBe(0);
  expect(await answer("Allow")).toMatchObject({ ok: true });
  expect(await pins()).toBe(1);
});

it("doesn't repeat a change with an unconfirmed outcome, and answers the chat", async () => {
  let tries = 0;
  const { answer, told } = await asked({
    pinning: async () => {
      tries++;
      return Promise.reject(new CommandError("unsure", "private detail"));
    },
  });
  expect(await answer("Allow")).toMatchObject({ ok: true });
  expect([tries, await told()]).toEqual([1, ["Allow", "Noted."]]);
});

it("tells the model which change is uncertain and which later calls never ran", () => {
  const call = { command: "pin.add", input: JSON.stringify(PIN) };
  const one = allowedAnswer({ calls: [call], question: "Pin?" }, ["unconfirmed"]);
  const two = allowedAnswer({ calls: [call, call], question: "Pin?" }, ["unconfirmed"]);
  for (const message of [one, two]) {
    expect(message.toLowerCase()).not.toContain("it failed");
    expect(message).toContain("may or may not have taken effect");
  }
  expect(one).not.toContain("Not run.");
  expect(two).toMatch(/unconfirmed[\s\S]+Not run\./u);
});

const EXTEND = { command: "load.history.extend", input: '{"load":"orders"}' };
const LOAD = { command: "load.history.start", input: '{"load":"orders"}' };
const OTHER = { command: "pin.add", input: JSON.stringify(PIN) };

it("goes on after a change that failed, unless the next builds on it", async () => {
  const ran: string[] = [];
  const failing = async ({ command }: typeof OTHER) => {
    ran.push(command);
    return Promise.resolve({ ok: command !== EXTEND.command, result: command });
  };
  expect(await runEach([EXTEND, OTHER, LOAD, OTHER], failing)).toHaveLength(2);
  expect(ran).toEqual([EXTEND.command, OTHER.command]);
});

it("runs nothing after a change that broke partway", async () => {
  const run = async () => Promise.reject(new Error("Broke"));
  expect(await runEach([OTHER, OTHER], run)).toEqual(["unconfirmed"]);
});

it("runs it once when two answers come together", async () => {
  const { answer, told, pins } = await asked();
  const both = await Promise.all([answer("Allow"), answer("Allow")]);
  expect(both.filter(({ ok }) => ok)).toHaveLength(1);
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
});

it("runs nothing after a no", async () => {
  const { answer, told, pins } = await asked();
  expect(await answer("Don't allow")).toMatchObject({ ok: true });
  expect([await pins(), await told()]).toEqual([0, ["Don't allow", "Noted."]]);
});

it("says once that a change may have happened when Dipper stopped partway, and never repeats it", async () => {
  const file = join(await tempFolder(), "pi.sqlite");
  let tries = 0;
  const begun = Promise.withResolvers<undefined>();
  const first = await asked({
    file,
    pinning: async () => {
      tries++;
      begun.resolve(undefined);
      return new Promise(() => undefined);
    },
  });
  void first.answer("Allow");
  await begun.promise;
  await first.agent.close();

  const { conversation } = first;
  const line =
    "Dipper stopped while making a change that was allowed: Pin Weekly sales. This may have happened, so check before trying again.";
  const second = await open({ file, responses: [] });
  expect(await toldIn(second.agent, conversation)).toEqual([line]);
  expect((await second.agent.get(MAYA, conversation))?.questions).toEqual([]);
  await second.agent.close();

  const prompts: string[] = [];
  const third = await open({
    file,
    responses: [
      ({ messages }) => {
        prompts.push(JSON.stringify(messages));
        return fauxAssistantMessage("I'll check.");
      },
    ],
  });
  await third.run("conversation.send", { conversation, text: "Did it work?" }, Sent);
  expect(await toldIn(third.agent, conversation)).toEqual([line, "I'll check."]);
  expect(prompts[0]).toContain("Check what it changed");
  expect(tries).toBe(1);
  await third.agent.close();
});

it("keeps the result when no AI model can answer after the yes, until the person tries again", async () => {
  let ready = true;
  const { answer, told, pins } = await asked({
    modelReady: () => ready,
    pinning: async () => {
      ready = false;
      return Promise.resolve();
    },
  });
  await answer("Allow");
  ready = true;
  await answer("Allow");
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
});

it("clears what an older version's work log kept of a chat when the chat is deleted", async () => {
  const work = memoryWork();
  const session = await open({ responses: [], ports: { work } });
  const { id: conversation } = await session.run("conversation.create", {}, Started);
  const at = "2026-11-18T10:00:00.000Z";
  await work.add(
    {
      id: "r_old",
      task: "command:chat.call",
      input: { asked: "Pin Weekly sales?" },
      person: MAYA,
      askedBy: MAYA,
      via: "person",
      origin: `chat:${conversation}`,
      parent: null,
      step: null,
      state: "done",
      due: null,
      question: null,
      yes: null,
      agreed: null,
      change: true,
      passed: true,
      began: true,
      stuck: false,
      poked: false,
      memo: null,
      result: null,
      error: null,
      tries: 1,
      holder: null,
      lease: null,
      created: at,
      updated: at,
      ended: at,
    },
    [],
  );
  await session.run("conversation.remove", { conversation }, Type.Unknown());
  expect((await work.read("r_old"))?.input).toBeNull();
});
