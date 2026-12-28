// A change the person allows in chat, from their answer to what the chat is told, as Dipper is
// stopped at each point in between.
import {
  chatTasks,
  CommandError,
  memoryWork,
  openSchedule,
  runCommand,
  type UsageEvent,
} from "@dipper/core";
import { afterEach, expect, it, setSystemTime, spyOn } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import Type from "typebox";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { CONFIG, MAYA, open, Started, Sent, Waited } from "../test/conversation.ts";
import { allowedAnswer } from "../conversations/write-answer.ts";

afterEach(() => {
  setSystemTime();
});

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

/** A chat where Dipper has asked Maya to pin an app, over a kernel whose process a test can stop. */
async function asked({
  pinning,
  modelReady = () => true,
}: { readonly pinning?: () => Promise<void>; readonly modelReady?: () => boolean } = {}) {
  const work = memoryWork();
  const process = { stopped: false };
  const claim: typeof work.claim = async (which) =>
    process.stopped ? Promise.reject(new Error("Stopped")) : work.claim(which);
  const session = await open({
    responses: asks(),
    modelReady,
    ports: { work: { ...work, claim } },
    ...(pinning === undefined ? {} : { pinning }),
  });
  const { run, stores, agent, context } = session;
  const effects = spyOn(agent.work, "run");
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
  /** The server's next look, after a restart. */
  const nextPass = async (): Promise<void> => {
    const services = {
      chat: () => agent.work,
      report: (_pass: string, error: unknown): never => {
        throw error;
      },
    };
    await openSchedule(CONFIG, { ...stores, work }, services).run("work");
  };
  /** The answers the chat was given, and Dipper's replies to them. */
  const told = async (): Promise<string[]> => {
    await agent.idle(MAYA, conversation);
    const { history = [] } = (await agent.get(MAYA, conversation)) ?? {};
    return history.flatMap((item) => {
      if (item.type === "answers") {
        return item.sets.flatMap(({ answers }) => answers.flatMap(({ picked = [] }) => picked));
      }
      return item.type === "agent" ? [item.text] : [];
    });
  };
  const runs = async () => work.from(`chat:${conversation}`);
  const pins = async () => (await run("pin.list", {}, Pins)).length;
  return {
    ...session,
    effects,
    events,
    work,
    process,
    conversation,
    answer,
    nextPass,
    told,
    runs,
    pins,
  };
}

it("runs what the person allowed once, tells the chat, and keeps who said yes to what", async () => {
  const { answer, told, runs, pins, work, events } = await asked();
  expect(await runs()).toEqual([]);
  expect(await answer("Allow")).toMatchObject({ ok: true });
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
  const opaque: unknown = expect.any(String);
  const request = events.find((event) => event.command === "conversation.send")?.activity;
  expect(events.find((event) => event.command === "pin.add")?.activity).toMatchObject({
    trigger: "unknown",
    executor: "worker",
    rootId: request?.rootId,
    parentId: request?.attemptId,
    workId: opaque,
  });
  const [write, call] = await runs();
  expect([write, call]).toMatchObject([
    { state: "done", person: MAYA, askedBy: MAYA },
    { state: "done", parent: write?.id },
  ]);
  const lines = await work.lines(write?.id ?? "");
  expect(lines.find(({ what }) => what === "agreed")).toMatchObject({ by: MAYA, via: "person" });
  expect(lines.find(({ what }) => what === "agreed")?.shown).toMatch(/weekly/iu);
  expect(lines.at(-1)).toMatchObject({ what: "done", outcome: "1 of 1 worked." });
  expect(await answer("Allow")).toMatchObject({ ok: false });
  expect(await pins()).toBe(1);
});

it("guards a write decision before the kernel or the effect when there is no durable work log", async () => {
  const { answer, context, runs, pins } = await asked();
  expect(await answer("Allow", { ...context, audit: undefined })).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(await runs()).toEqual([]);
  expect(await pins()).toBe(0);
  expect(await answer("Allow")).toMatchObject({ ok: true });
  expect(await pins()).toBe(1);
  // The yes is a line of the work it allowed, so it isn't written down a second time.
  expect(await context.audit?.list({})).toEqual([]);
});

it("leaves a change with an unconfirmed outcome for a person to check", async () => {
  const { answer, runs, nextPass, effects, work } = await asked({
    pinning: async () => Promise.reject(new CommandError("unsure", "private detail")),
  });
  expect(await answer("Allow")).toMatchObject({ ok: true });
  await nextPass();
  const [write, call] = await runs();
  expect((await work.lines(write?.id ?? "")).at(-1)?.outcome).toContain("unconfirmed");
  expect(call?.state).toBe("unknown");
  expect(call?.error).not.toContain("private detail");
  expect(effects).toHaveBeenCalledTimes(1);
});

it("tells the model which change is uncertain and which later calls never ran", () => {
  const call = { command: "pin.add", input: JSON.stringify(PIN) };
  const one = allowedAnswer({ calls: [call], question: "Pin?" }, [{ ok: false, why: null }]);
  const two = allowedAnswer({ calls: [call, call], question: "Pin?" }, [{ ok: false, why: null }]);
  for (const message of [one, two]) {
    expect(message.toLowerCase()).not.toContain("it failed");
    expect(message).toContain("may or may not have taken effect");
  }
  expect(one).not.toContain("Not run.");
  expect(two).not.toContain("ran each exact call");
  expect(two).toMatch(/unconfirmed[\s\S]+Not run\./u);
});

it("runs it once when two answers come together", async () => {
  const { answer, told, pins } = await asked();
  const both = await Promise.all([answer("Allow"), answer("Allow")]);
  expect(both.filter(({ ok }) => ok)).toHaveLength(1);
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
});

it("runs nothing after a no, which is kept too", async () => {
  const { answer, told, runs, pins, work } = await asked();
  expect(await answer("Don't allow")).toMatchObject({ ok: true });
  expect([await pins(), await told()]).toEqual([0, ["Don't allow", "Noted."]]);
  const [write, ...calls] = await runs();
  expect([write?.state, calls]).toEqual(["stopped", []]);
  expect((await work.lines(write?.id ?? "")).at(-1)).toMatchObject({ what: "declined", by: MAYA });
});

it("goes on after a restart when Dipper stopped just after the yes, and tells the chat once", async () => {
  const { answer, told, pins, process, nextPass } = await asked();
  process.stopped = true;
  await answer("Allow").catch(() => undefined);
  expect([await pins(), await told()]).toEqual([0, []]);
  process.stopped = false;
  await nextPass();
  await nextPass();
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
});

/** A chat whose allowed change Dipper was stopped partway through, and never heard back from. */
async function cutOff() {
  const pin = { tries: 0, hangs: true };
  const session = await asked({
    pinning: async () => {
      pin.tries++;
      return pin.hangs ? new Promise(() => undefined) : Promise.resolve();
    },
  });
  session.answer("Allow").catch(() => undefined);
  while (pin.tries === 0) {
    await Bun.sleep(5);
  }
  setSystemTime(new Date(Date.now() + 120_000));
  await session.nextPass();
  await session.nextPass();
  const [write, call] = await session.runs();
  if (write === undefined || call === undefined) {
    throw new Error("The kernel has no such change.");
  }
  return { ...session, pin, write, call };
}

it("never repeats one that Dipper stopped partway through, and says it may have happened", async () => {
  const { pin, write, call, told, pins, run } = await cutOff();
  expect([pin.tries, await pins()]).toEqual([1, 0]);
  expect([write.state, call.state]).toEqual(["done", "unknown"]);
  expect(await told()).toEqual(["Allow", "Noted."]);
  const Needing = Type.Object({ work: Type.Array(Type.Unknown()) });
  expect((await run("run.needing", {}, Needing)).work).toMatchObject([
    { id: call.id, about: "A change in a chat", needs: "unknown" },
  ]);
});

it("tries a cut-off one again only when its own person asks and says yes", async () => {
  const { pin, call, work, agent, run, nextPass, pins, effects } = await cutOff();
  const { id, task, input } = call;
  const theirs = chatTasks(agent.work).find(({ name }) => name === task);
  expect(await theirs?.barred(input, "li@acme.com")).toMatch(/only as the person who allowed it/u);
  const Id = Type.Object({ id: Type.String() });
  await run("run.retry", { run: id }, Id);
  await nextPass();
  const question = (await work.read(id))?.question;
  expect([question?.words, pin.tries]).toEqual(["Try again: Pin Weekly sales? (pin.add)", 1]);
  pin.hangs = false;
  await run("run.answer", { run: id, seen: question?.seen, yes: true }, Id);
  await nextPass();
  expect([(await work.read(id))?.state, pin.tries, await pins()]).toEqual(["done", 2, 1]);
  const [first, again] = effects.mock.calls.map(([, , , options]) => options);
  if (!first || !again) {
    throw new Error("Expected both approved attempts.");
  }
  expect(first.operationId).toBeDefined();
  expect(again.operationId).toBeDefined();
  expect(again.operationId).not.toBe(first.operationId);
  expect(again.activity).toEqual(first.activity);
});

it("leaves an allowed change alone when the person writes before it is over", async () => {
  const { answer, conversation, run, told, pins, process, nextPass, events } = await asked();
  process.stopped = true;
  await answer("Allow").catch(() => undefined);
  await run("conversation.send", { conversation, text: "Any news?" }, Sent);
  process.stopped = false;
  await nextPass();
  expect([await pins(), await told()]).toEqual([1, ["Noted.", "Allow", "Noted again."]]);
  const [original, news] = events.filter((event) => event.command === "conversation.send");
  expect(original?.activity?.rootId).not.toBe(news?.activity?.rootId);
  expect(events.find((event) => event.command === "pin.add")?.activity?.rootId).toBe(
    original?.activity?.rootId,
  );
});

it("clears its words when the chat is deleted", async () => {
  const { answer, conversation, context, runs, work } = await asked();
  await answer("Allow");
  expect(await runCommand("conversation.remove", { conversation }, context)).toMatchObject({
    ok: true,
  });
  const kept = await runs();
  expect(kept.map(({ input, result }) => [input, result])).toEqual([
    [null, null],
    [null, null],
  ]);
  const lines = await Promise.all(kept.map(async ({ id }) => work.lines(id)));
  expect(lines.flat().flatMap(({ shown }) => shown ?? [])).toEqual([]);
});

it("tells the chat once an AI model is back, when none could answer after the yes", async () => {
  let ready = true;
  const { answer, told, runs, pins, nextPass } = await asked({ modelReady: () => ready });
  ready = false;
  // It resolves only once the chat is told.
  const answered = answer("Allow");
  await eventually(async () => {
    expect((await runs())[0]?.tries).toBeGreaterThan(0);
  });
  ready = true;
  setSystemTime(new Date(Date.now() + 120_000));
  await nextPass();
  expect((await runs())[0]?.state).toBe("done");
  expect([await pins(), await told()]).toEqual([1, ["Allow", "Noted."]]);
  await answered;
});
