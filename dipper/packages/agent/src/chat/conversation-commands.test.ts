// The conversation.* commands over a real agent on the faux AI model: sending, waiting, answering,
// and who reaches what. The caller is on the CLI, as someone at a terminal is.
import { runCommand, type WebReader } from "@dipper/core";
import { expect, it } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import Type, { type Static } from "typebox";
import { ChatStatus, ConversationDetail } from "../browser.ts";
import { MAYA, SAM, open, Started, Sent, Waited } from "../test/conversation.ts";

const said = (messages: Static<typeof Waited>["messages"]): string[] =>
  messages.flatMap((item) => (item.type === "agent" ? [item.text] : []));

it("sends, waits for the reply, and reads on from the cursor", async () => {
  const { run } = await open({
    responses: [fauxAssistantMessage("Net revenue was $5."), fauxAssistantMessage("Up 2%.")],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const first = await run("conversation.send", { conversation, text: "Revenue?" }, Sent);
  const reply = await run("conversation.wait", { conversation, after: first.cursor }, Waited);
  expect(reply).toMatchObject({ working: false, questions: [] });
  expect(reply.problem).toBeUndefined();
  expect(said(reply.messages)).toEqual(["Net revenue was $5."]);
  await run("conversation.send", { conversation, text: "Change?" }, Sent);
  // Without a cursor, it returns what follows the last message.
  const next = await run("conversation.wait", { conversation }, Waited);
  expect(next.messages.map(({ type }) => type)).toEqual(["agent"]);
  expect(said(next.messages)).toEqual(["Up 2%."]);
  const nothing = await run("conversation.wait", { conversation, after: next.cursor }, Waited);
  expect(nothing.messages).toEqual([]);
});

it("gives a message sent twice under one ID the cursor of its first send", async () => {
  const { run } = await open({ responses: [fauxAssistantMessage("Net revenue was $5.")] });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const message = { conversation, text: "Revenue?", requestId: "r1" };
  const first = await run("conversation.send", message, Sent);
  await run("conversation.wait", { conversation }, Waited);
  // A caller that lost the first reply sends again, and still reads the answer.
  const again = await run("conversation.send", message, Sent);
  expect(again).toEqual(first);
  const reply = await run("conversation.wait", { conversation, after: again.cursor }, Waited);
  expect(said(reply.messages)).toEqual(["Net revenue was $5."]);
});

it("returns while Dipper is still working once the time is up, and when the caller leaves", async () => {
  const { run, codeOf, context } = await open({
    tokensPerSecond: 5,
    responses: [fauxAssistantMessage("word ".repeat(400))],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "Go" }, Sent);
  const waited = await run("conversation.wait", { conversation, seconds: 1 }, Waited);
  expect(waited.working).toBe(true);
  const left = { ...context, signal: AbortSignal.timeout(50) };
  const started = performance.now();
  expect(await codeOf("conversation.wait", { conversation, seconds: 50 }, left)).toBe("ok");
  expect(performance.now() - started).toBeLessThan(5000);
  expect(await codeOf("conversation.stop", { conversation })).toBe("ok");
  const stopped = await run("conversation.wait", { conversation }, Waited);
  expect(stopped.working).toBe(false);
});

it("says why a reply failed, even when the wait began after it did", async () => {
  const { agent, run } = await open({
    responses: [
      fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid api request" }),
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "Go" }, Sent);
  await agent.idle(MAYA, conversation);
  const waited = await run("conversation.wait", { conversation }, Waited);
  expect(waited).toMatchObject({ working: false, problem: "invalid api request" });
});

it("answers a multiple-choice question once, by its exact label", async () => {
  const question = {
    question: "Which year?",
    header: "Year",
    options: [
      { label: "Fiscal", description: "From February" },
      { label: "Calendar", description: "From January" },
    ],
    multiSelect: false,
  };
  const { run, codeOf, context, stores } = await open({
    responses: [
      fauxAssistantMessage(fauxToolCall("ask", { questions: [question] }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Fiscal it is."),
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "Revenue?" }, Sent);
  const { questions } = await run("conversation.wait", { conversation }, Waited);
  const [asked] = questions;
  const questionsId = asked?.id ?? "";
  expect(asked?.questions[0]?.options.map(({ label }) => label)).toEqual(["Fiscal", "Calendar"]);
  const pick = (label: string) => ({
    conversation,
    questionsId,
    answers: [{ question: 0, picked: [label] }],
  });
  expect(await codeOf("conversation.answer", pick("Lunar"))).toBe("invalid_input");
  expect(
    await codeOf("conversation.answer", pick("Fiscal"), { ...context, audit: undefined }),
  ).toBe("ok");
  expect(await codeOf("conversation.answer", pick("Calendar"))).toBe("conflict");
  expect(await stores.audit?.list({})).toEqual([]);
  const reply = await run("conversation.wait", { conversation }, Waited);
  expect(said(reply.messages)).toEqual(["Fiscal it is."]);
  expect(reply.questions).toEqual([]);
});

it("reaches only the caller's own conversations", async () => {
  const { as, run, codeOf } = await open({ responses: [] });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const sam = await as(SAM);
  const calls: [string, object][] = [
    ["conversation.get", {}],
    ["conversation.send", { text: "Hi" }],
    ["conversation.wait", { seconds: 1 }],
    ["conversation.answer", { questionsId: "x", answers: [{ question: 0, picked: ["Allow"] }] }],
    ["conversation.withdraw", { message: "x" }],
    ["conversation.stop", {}],
    ["conversation.read", {}],
    ["conversation.set", { approval: "manual" }],
    ["conversation.image.get", { ref: "1-0" }],
    ["conversation.answer.get", { call: "x" }],
    ["conversation.answer.export", { call: "x", format: "csv" }],
    ["conversation.rate", { answer: 0, rating: "up" }],
    ["conversation.ratings", {}],
    ["conversation.remove", {}],
  ];
  for (const [name, input] of calls) {
    expect([name, await codeOf(name, { conversation, ...input }, sam)]).toEqual([
      name,
      "not_found",
    ]);
  }
  expect(await codeOf("conversation.get", { conversation })).toBe("ok");
});

it("only offers approval changes, and checks messages and ratings", async () => {
  const { run, codeOf } = await open({ responses: [fauxAssistantMessage("Hi.")] });
  const { id: conversation } = await run("conversation.create", { approval: "manual" }, Started);
  expect(await codeOf("conversation.set", { conversation })).toBe("invalid_input");
  for (const setting of [{ speed: "fast" }, { thinking: "low" }]) {
    expect(await codeOf("conversation.create", setting)).toBe("invalid_input");
    expect(await codeOf("conversation.set", { conversation, ...setting })).toBe("invalid_input");
  }
  const options = await run("conversation.options", {}, ChatStatus);
  expect(options.approvals).toBeDefined();
  expect(options).not.toHaveProperty("speeds");
  expect(options).not.toHaveProperty("thinking");
  const both = { conversation, approval: "manual", thinking: "low" };
  expect(await codeOf("conversation.set", both)).toBe("invalid_input");
  expect(await codeOf("conversation.create", { approval: "all" })).toBe("invalid_input");
  expect(await codeOf("conversation.set", { conversation, approval: "all" })).toBe("invalid_input");
  expect(await codeOf("conversation.set", { conversation, approval: "manual" })).toBe("ok");
  const detail = await run("conversation.get", { conversation }, ConversationDetail);
  expect(detail.approval).toBe("manual");
  for (const field of ["speed", "speeds", "thinking", "thinkingLevels"]) {
    expect(detail).not.toHaveProperty(field);
  }

  expect(await codeOf("conversation.send", { conversation })).toBe("invalid_input");
  const fake = [{ mimeType: "image/png", base64: "aGVsbG8=" }];
  expect(await codeOf("conversation.send", { conversation, images: fake })).toBe("invalid_input");
  await run("conversation.send", { conversation, text: "Hello" }, Sent);
  await run("conversation.wait", { conversation }, Waited);
  const up = { conversation, answer: 0, rating: "up", comment: " Nice " };
  expect(await codeOf("conversation.rate", { ...up, answer: 1 })).toBe("invalid_input");
  expect(await codeOf("conversation.rate", up)).toBe("ok");
  const Ratings = Type.Array(Type.Object({ rating: Type.String() }));
  expect(await run("conversation.ratings", { conversation }, Ratings)).toMatchObject([
    { rating: "up" },
  ]);
});

const page: WebReader = {
  read: async (url) => Promise.resolve({ url, text: "Prices went up." }),
};

it("allows what a routine asked for, and always, from the command line", async () => {
  const url = "https://example.com/prices";
  const { run, context, stores } = await open({
    web: page,
    responses: [
      fauxAssistantMessage(fauxToolCall("run_command", { command: "web.read", input: { url } }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Prices went up."),
    ],
  });
  const routine = await run(
    "routine.create",
    { name: "Prices", prompt: "Read the prices", schedule: "0 9 * * 1" },
    Type.Object({ id: Type.String(), conversation: Type.String() }),
  );
  const { conversation } = routine;
  expect(await runCommand("routine.run", { id: routine.id }, context)).toMatchObject({ ok: true });
  const { questions } = await run("conversation.wait", { conversation }, Waited);
  const [permission] = questions;
  if (!permission) {
    throw new Error("Expected a request to read a new web host.");
  }
  const label = "Allow always for this routine";
  expect(permission.questions[0]?.options.map((option) => option.label)).toContain(label);
  const answers = [{ question: 0, picked: [label] }];
  const input = { conversation, questionsId: permission.id, answers };
  expect(
    await runCommand("conversation.answer", input, { ...context, audit: undefined }),
  ).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect((await stores.routines.get(routine.id))?.grants ?? []).toEqual([]);
  await run("conversation.answer", input, Type.Object({ cursor: Type.Integer() }));
  expect(
    (await stores.audit?.list({}))?.filter((row) => row.command === "conversation.answer"),
  ).toMatchObject([{ outcome: "succeeded", person: MAYA }]);
  expect((await stores.routines.get(routine.id))?.grants).toMatchObject([
    { command: "web.read", target: url },
  ]);
});

it("goes on waiting while what the person allowed runs", async () => {
  const started = Promise.withResolvers<undefined>();
  const saving = Promise.withResolvers<undefined>();
  const { run, context, stores } = await open({
    pinning: async () => {
      started.resolve(undefined);
      await saving.promise;
    },
    responses: [
      fauxAssistantMessage(
        fauxToolCall("run_command", { command: "command.describe", input: { name: "pin.add" } }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(
        fauxToolCall("run_command", { command: "pin.add", input: { app: "weekly-sales" } }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("Pinned it."),
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "Pin Weekly sales" }, Sent);
  const { questions, cursor } = await run("conversation.wait", { conversation }, Waited);
  const answers = [{ question: 0, picked: ["Allow"] }];
  const answer = { conversation, questionsId: questions[0]?.id ?? "", answers };
  const answered = runCommand("conversation.answer", answer, context);
  await started.promise;
  // As for someone whose connection dropped while it ran, or who waits elsewhere.
  const during = await run("conversation.wait", { conversation, seconds: 1 }, Waited);
  expect(during.working).toBe(true);
  const waiting = run("conversation.wait", { conversation, after: cursor }, Waited);
  saving.resolve(undefined);
  expect(said((await waiting).messages)).toEqual(["Pinned it."]);
  expect(await answered).toMatchObject({ ok: true });
  expect((await stores.homeDesks.get(MAYA))?.data.pins).toMatchObject([{ id: "weekly-sales" }]);
  expect(await runCommand("pin.list", {}, context)).toMatchObject({
    ok: true,
    result: [{ id: "weekly-sales" }],
  });
});

it("shows the AI model a component's fields in one short lookup", async () => {
  const input = { name: "app.edit", op: "component.add", type: "scatter" };
  let read = "";
  const { run } = await open({
    responses: [
      fauxAssistantMessage(fauxToolCall("run_command", { command: "command.describe", input }), {
        stopReason: "toolUse",
      }),
      ({ messages }) => {
        const texts = messages.flatMap((message) =>
          message.role === "toolResult"
            ? message.content.flatMap((item) => (item.type === "text" ? [item.text] : []))
            : [],
        );
        read = texts.find((text) => text.startsWith('{"result"')) ?? "";
        return fauxAssistantMessage("Read it.");
      },
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "What can a scatter plot do?" }, Sent);
  await run("conversation.wait", { conversation }, Waited);
  expect(read).toContain(`{"name":"x_scale","type":"'linear' | 'log'","about":"How x is spaced."}`);
  expect(read).toContain('{"name":"title","type":"string"}');
  expect(read.length).toBeLessThan(4000);
});

it("talks as technically as the person set in chat, from its next words on", async () => {
  const prompts: string[] = [];
  const read =
    (reply: ReturnType<typeof fauxAssistantMessage>) =>
    (context: unknown): ReturnType<typeof fauxAssistantMessage> => {
      prompts.push(JSON.stringify(context));
      return reply;
    };
  const { run, stores } = await open({
    responses: [
      read(
        fauxAssistantMessage(
          fauxToolCall("run_command", {
            command: "command.describe",
            input: { name: "person.fluency.set" },
          }),
          { stopReason: "toolUse" },
        ),
      ),
      fauxAssistantMessage(
        fauxToolCall("run_command", {
          command: "person.fluency.set",
          input: { fluency: "technical" },
        }),
        { stopReason: "toolUse" },
      ),
      read(fauxAssistantMessage("Will do.")),
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  await run("conversation.send", { conversation, text: "You can be more technical" }, Sent);
  // It is only about the words, so Dipper doesn't ask first.
  expect(await run("conversation.wait", { conversation }, Waited)).toMatchObject({
    working: false,
    questions: [],
  });
  expect(await stores.fluency.get(MAYA)).toBe("technical");
  expect(prompts[0]).toContain("Write for someone who isn't technical");
  expect(prompts[0]).not.toContain("Write for someone technical");
  expect(prompts[1]).toContain("Write for someone technical");
});
