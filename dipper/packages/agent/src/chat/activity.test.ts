import { runCommand, type Context, type UsageEvent } from "@dipper/core";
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
  // Use a marker that cannot match the privateChat metadata field.
  for (const requestId of ["not-for-logs-first", "not-for-logs-second", "not-for-logs-third"]) {
    const result = await runCommand(
      "conversation.send",
      { conversation, text: "not-for-logs text", requestId },
      requestId === "not-for-logs-third"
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
      privateChat: true,
      trigger: send.trigger,
      initiator: send.initiator,
    });
  }
  expect(new Set(calls.map((call) => call.attemptId)).size).toBe(4);
  expect(JSON.stringify(events)).not.toContain("not-for-logs");
});

it("tells a notebook the person ran from one the agent ran in their turn, whatever the agent claims", async () => {
  const claims = { app: "refund-check", trigger: "human", executor: "caller", parentId: null };
  const analysis = (input: Record<string, string | null>) =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: "analysis.run", input }), {
      stopReason: "toolUse",
    });
  const { run, agent, context, stores } = await open({
    responses: [analysis({ app: "refund-check" }), analysis(claims), fauxAssistantMessage("Done")],
  });
  const { id: conversation } = await run("conversation.create", {}, Started);
  const events: UsageEvent[] = [];
  spyOn(stores.usage, "record").mockImplementation((event) => {
    events.push(event);
  });
  const web: Context = { ...context, surface: { name: "web", via: "session" } };
  const send = { conversation, text: "How are refunds?", requestId: "one" };
  expect((await runCommand("conversation.send", send, web)).ok).toBe(true);
  await agent.idle(MAYA, conversation);
  await runCommand("analysis.run", { app: "refund-check" }, web);
  const message = events.find((event) => event.command === "conversation.send")?.activity;
  const runs = events.filter((event) => event.command === "analysis.run");
  const direct = runs.at(-1);
  expect(runs).toHaveLength(3);
  for (const { person, surface, activity } of runs.slice(0, 2)) {
    expect({ person, surface }).toEqual({ person: MAYA, surface: "chat" });
    expect(activity).toMatchObject({
      trigger: "human",
      initiator: MAYA,
      executor: "agent",
      rootId: message?.rootId,
      parentId: message?.attemptId,
    });
  }
  expect(direct).toMatchObject({
    person: MAYA,
    surface: "web",
    activity: { trigger: "human", initiator: MAYA, executor: "caller" },
  });
  expect(direct?.activity).not.toHaveProperty("parentId");
  expect(direct?.activity?.rootId).not.toBe(message?.rootId);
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
      { conversation, text: "not-for-logs message", requestId: "not-for-logs-key" },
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
  expect(JSON.stringify(events)).not.toContain("not-for-logs");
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
