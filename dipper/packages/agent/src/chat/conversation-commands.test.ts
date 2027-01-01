// The conversation.* commands over a real agent on the faux AI model: sending, waiting, answering,
// and who reaches what. The caller is on the CLI, as someone at a terminal is.
import { runCommand } from "@dipper/core";
import { expect, it } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import Type, { type Static } from "typebox";
import { ChatStatus, ConversationDetail } from "../browser.ts";
import { MAYA, SAM, open, Started, Sent, Waited } from "../test/conversation.ts";

const said = (messages: Static<typeof Waited>["messages"]): string[] =>
  messages.flatMap((item) => (item.type === "agent" ? [item.text] : []));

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
