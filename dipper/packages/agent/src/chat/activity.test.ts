import { runCommand, type UsageEvent } from "@dipper/core";
import Type from "typebox";
import { expect, it, spyOn } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { MAYA, open, Started } from "../test/conversation.ts";

const tool = () =>
  fauxAssistantMessage(fauxToolCall("run_command", { command: "whoami" }), {
    stopReason: "toolUse",
  });
it("links tool calls to the individual session send, never the chat or the CLI identity", async () => {
  const { run, agent, context, stores } = await open({
    responses: [
      tool(),
      tool(),
      fauxAssistantMessage("Done"),
      tool(),
      fauxAssistantMessage("Done"),
      tool(),
      fauxAssistantMessage("Done"),
    ],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const events: UsageEvent[] = [];
  spyOn(stores.usage, "record").mockImplementation((event) => {
    events.push(event);
  });
  for (const requestId of ["private-first", "private-second", "private-third"]) {
    const result = await runCommand(
      "conversation.send",
      { conversation, text: "private text", requestId },
      requestId === "private-third"
        ? context
        : { ...context, surface: { name: "web", via: "session" } },
    );
    expect(result.ok).toBe(true);
    await agent.idle(MAYA, conversation);
  }
  const activities = (name: string) =>
    events
      .filter((event) => event.command === name)
      .map((event) => {
        if (event.activity === undefined) {
          throw new Error("Missing activity");
        }
        return event.activity;
      });
  const [first, second, third] = activities("conversation.send");
  if (!first || !second || !third) {
    throw new Error("Missing send");
  }
  expect(first).toMatchObject({ trigger: "human", initiator: MAYA });
  expect(second).toMatchObject({ trigger: "human", initiator: MAYA });
  expect(first.rootId).not.toBe(second.rootId);
  expect(third.trigger).toBe("unknown");
  const calls = activities("whoami");
  expect(calls).toHaveLength(4);
  for (const [i, send] of [first, first, second, third].entries()) {
    expect(calls[i]).toMatchObject({
      rootId: send.rootId,
      executor: "agent",
      parentId: send.attemptId,
      trigger: send.trigger,
      initiator: send.initiator,
    });
  }
  expect(new Set(calls.map((call) => call.attemptId)).size).toBe(4);
  expect(JSON.stringify(events)).not.toContain("private");
});

it("counts concurrent and later sends of the same admitted message as attempts of one request", async () => {
  const { run, agent, context, stores } = await open({
    responses: [tool(), fauxAssistantMessage("Done")],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const events: UsageEvent[] = [];
  spyOn(stores.usage, "record").mockImplementation((event) => {
    events.push(event);
  });
  const send = async () =>
    runCommand(
      "conversation.send",
      { conversation, text: "private message", requestId: "private-key" },
      { ...context, surface: { name: "web", via: "session" } },
    );
  for (const reply of await Promise.all([send(), send()])) {
    expect(reply.ok).toBe(true);
  }
  await agent.idle(MAYA, conversation);
  expect((await send()).ok).toBe(true);
  const attempts = events.filter((e) => e.command === "conversation.send").map((e) => e.activity);
  expect(attempts).toHaveLength(3);
  expect(new Set(attempts.map((a) => a?.attemptId)).size).toBe(3);
  const calls = events.filter((e) => e.command === "whoami");
  expect(calls).toHaveLength(1);
  const root = calls[0]?.activity?.rootId;
  expect(root).toBeString();
  expect(attempts.map((a) => a?.rootId)).toEqual([root, root, root]);
  expect(JSON.stringify(events)).not.toContain("private");
});

it("keeps a manual routine's caller separate from its next scheduled turn", async () => {
  const { run, agent, context, stores } = await open({
    responses: [tool(), fauxAssistantMessage("Done"), tool(), fauxAssistantMessage("Done")],
  });
  const events: UsageEvent[] = [];
  spyOn(stores.usage, "record").mockImplementation((event) => {
    events.push(event);
  });
  const { id, conversation } = await run(
    "routine.create",
    { name: "Check", prompt: "Who?", schedule: "0 9 * * 1" },
    Type.Object({ id: Type.String(), conversation: Type.String() }),
  );
  expect((await runCommand("routine.run", { id }, context)).ok).toBe(true);
  await agent.idle(MAYA, conversation);
  const routine = await stores.routines.get(id);
  if (!routine) {
    throw new Error("Missing routine");
  }
  await agent.routineRunner.start(routine, { at: context.now(), requestId: "private-scheduled" });
  await agent.idle(MAYA, conversation);
  const [manual, scheduled] = events
    .filter((event) => event.command === "whoami")
    .map((event) => event.activity);
  const start = events.find((event) => event.command === "routine.run")?.activity;
  expect(manual).toMatchObject({
    executor: "agent",
    trigger: "unknown",
    rootId: start?.rootId,
    parentId: start?.attemptId,
  });
  expect(scheduled).toMatchObject({ executor: "agent", trigger: "schedule", initiator: null });
  expect(scheduled?.rootId).not.toBe(manual?.rootId);
  expect(scheduled?.workId).not.toBe(manual?.workId);
  expect(JSON.stringify(events)).not.toContain("private-scheduled");
});
