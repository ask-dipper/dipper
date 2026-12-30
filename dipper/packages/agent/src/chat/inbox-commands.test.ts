import { setTimeout as sleep } from "node:timers/promises";
import { openSchedule, runCommand, type Context } from "@dipper/core";
import { InboxItem } from "@dipper/core/browser";
import { expect, it, onTestFinished } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { Context as PiContext } from "@earendil-works/pi-ai";
import Type from "typebox";
import { Value } from "typebox/value";
import { CONFIG, MAYA, SAM, open, Started, Waited } from "../test/conversation.ts";

function messageSteps(request: {
  to: string;
  commands: { command: string; input: typeof weekend }[];
}) {
  return [
    fauxAssistantMessage(fauxToolCall("run_command", { command: "inbox.list", input: {} }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(
      fauxToolCall("run_command", {
        command: "inbox.request",
        input: request,
      }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("Sent."),
  ];
}

type Session = Awaited<ReturnType<typeof open>>;
type Runs = Pick<Session["agent"], "routineRunner">;

/** The timers of the web server this agent runs in, and its loop that does work that is due. */
function serving({ agent, stores }: Pick<Session, "stores"> & { agent: Runs }) {
  const passes = openSchedule(CONFIG, stores, {
    agent: async () => Promise.resolve({ routineRunner: agent.routineRunner }),
    report: (_pass, error) => {
      throw error;
    },
  });
  const worker = passes.startWork();
  const stop = async () => worker.stop(1000);
  onTestFinished(stop);
  return { ...passes, stop };
}

/** Waits for the kernel's loop, which looks each second. */
async function until(done: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; !(await done()); tries++) {
    if (tries > 100) {
      throw new Error("It never came to that.");
    }
    await sleep(50);
  }
}

/** The routine's question, once its owner's Inbox has it. */
async function waitForApproval(
  { stores }: Pick<Awaited<ReturnType<typeof open>>, "stores">,
  routine: string,
): Promise<InboxItem> {
  const read = async () => stores.inbox.get(MAYA, `routine-${routine}`);
  await until(async () => {
    const item = await read();
    return item?.needsAnswer === true && !item.done;
  });
  const item = await read();
  if (item === undefined) {
    throw new Error("Expected a question");
  }
  return item;
}

const weekend = { load: "orders", from: "2026-12-19", to: "2026-12-20", reload: true };
const devEmail = "dev@acme.com";

function weekendPorts(
  starts: unknown[],
  mail: unknown[],
): Pick<Context, "loads" | "histories" | "inboxMail" | "pagesUrl"> {
  const unused = async (): Promise<never> => Promise.reject(new Error("Unexpected load operation"));
  const { from, to } = weekend;
  return {
    pagesUrl: "https://example.test",
    inboxMail: async (message) => {
      mail.push(message);
      return Promise.resolve();
    },
    loads: {
      list: async () =>
        Promise.resolve([
          {
            name: "orders",
            title: "Shopify orders",
            dataset: "raw",
            location: "shop",
            settings: [],
            schedules: [],
            byDay: true,
          },
        ]),
      start: unused,
      switchSchedule: unused,
      reload: unused,
      locations: unused,
    },
    histories: {
      get: unused,
      cancel: unused,
      read: unused,
      plan: async () =>
        Promise.resolve({
          days: {
            first: from,
            last: to,
            perRun: 1,
            loaded: 0,
            missingDays: 2,
            missing: [{ from, to }],
          },
        }),
      start: async (call) => {
        starts.push(call);
        return Promise.resolve({
          alreadyLoaded: 0,
          runs: 2,
          historyLoad: {
            id: "weekend-run",
            from,
            to,
            status: "running",
            days: 2,
            loaded: 0,
            canceled: 0,
            failed: 0,
            startedAt: "2026-12-21T14:00:00.000Z",
          },
        });
      },
    },
  };
}

it("Maya reviews the Monday routine's request, Dev allows the weekend reload once and both see its run ID", async () => {
  const starts: unknown[] = [];
  const mail: unknown[] = [];
  const request = { to: "@dev", commands: [{ command: "load.history.start", input: weekend }] };
  const session = await open({
    responses: messageSteps(request),
    ports: weekendPorts(starts, mail),
  });
  const { run, context, stores, as } = session;
  const { id, conversation } = await run(
    "routine.create",
    {
      name: "Monday orders",
      prompt: "Ask Dev to reload the missing Shopify orders.",
      schedule: "0 9 * * 1",
    },
    Type.Object({ id: Type.String(), conversation: Type.String() }),
  );
  serving(session);
  expect((await runCommand("routine.run", { id }, context)).ok).toBe(true);
  await waitForApproval(session, id);
  const question = await run("inbox.get", { id: `routine-${id}` }, InboxItem);
  expect(question).toMatchObject({ conversation, needsAnswer: true });
  expect(await stores.inbox.list(devEmail)).toEqual([]);
  const { questions, cursor } = await run("conversation.wait", { conversation }, Waited);
  for (const detail of [devEmail, weekend.from, weekend.to, "load.history.start"]) {
    expect(JSON.stringify(questions)).toContain(detail);
  }
  const answer = {
    conversation: question.conversation,
    questionsId: questions[0]?.id,
    answers: [{ question: 0, picked: ["Allow"] }],
  };
  expect(await runCommand("conversation.answer", answer, context)).toMatchObject({ ok: true });
  await run("conversation.wait", { conversation, after: cursor }, Waited);
  const [thread] = await stores.inbox.list(devEmail);
  expect(thread?.needsAnswer).toBe(true);
  const item = await run("inbox.get", { id: thread?.id }, InboxItem);
  expect(item.messages[0]).toMatchObject({ request: { to: devEmail } });
  expect(mail).toMatchObject([{ to: devEmail }]);
  expect(starts).toEqual([]);
  const allow = {
    id: item.id,
    version: item.version,

    decision: "allow",
  };
  expect((await runCommand("inbox.answer", allow, context)).ok).toBe(false);
  const dev = await as(devEmail);
  const attempts = await Promise.all([
    runCommand("inbox.answer", allow, dev),
    runCommand("inbox.answer", allow, dev),
  ]);
  expect(attempts.filter(({ ok }) => ok)).toHaveLength(1);
  expect(starts).toMatchObject([{ ...weekend, tags: { "dipper/started-by": devEmail } }]);
  const receipt = await run("inbox.get", { id: item.id }, InboxItem);
  expect(receipt.messages[0]?.request?.state).toBe("succeeded");
  expect(receipt.messages[0]?.request?.result).toContain("weekend-run");
  expect(await runCommand("inbox.get", { id: item.id }, dev)).toMatchObject({
    ok: true,
    result: { messages: receipt.messages },
  });
});
type Reply = ReturnType<typeof fauxAssistantMessage>;

/** Runs a routine once, its AI model answering each turn and each request for a summary. */
async function runOnce(when: object, answer: (turn: number) => Reply, summary: Reply) {
  let turns = 0;
  const session = await open({
    responses: Array.from({ length: 250 }, () => ({ messages }: PiContext) => {
      if (JSON.stringify(messages.at(-1)).includes("<conversation>")) {
        return summary;
      }
      turns += 1;
      return answer(turns);
    }),
  });
  const { run, context, stores } = session;
  const { id } = await run(
    "routine.create",
    { name: "Month-end review", prompt: "Review every app.", ...when },
    Started,
  );
  serving(session);
  expect((await runCommand("routine.run", { id }, context)).ok).toBe(true);
  const notice = async () => stores.inbox.get(MAYA, `routine-${id}`);
  await until(async () => (await notice()) !== undefined);
  return {
    turns,
    told: (await notice())?.messages.at(-1)?.text,
    runs: await runCommand("routine.runs", { id }, context),
    state: (await stores.routines.get(id))?.state,
  };
}

const list = fauxAssistantMessage(fauxToolCall("run_command", { command: "app.list", input: {} }), {
  stopReason: "toolUse",
});

const ONCE = { runAt: "2099-12-31T09:00:00Z" };
const SUMMARY = fauxAssistantMessage("So far, it listed the apps.");

it("tells the owner when a routine hit its step limit, and doesn't call it done", async () => {
  const { turns, told, runs, state } = await runOnce(ONCE, () => list, SUMMARY);
  expect(turns).toBe(100);
  expect(told).toContain("Dipper stopped this run at its limit of 100 steps");
  expect(runs).toMatchObject({ result: [{ outcome: "failed", summary: null }] });
  expect(state).toBe("paused");
});

it("tells the owner when a routine stopped early because its chat couldn't be summarized", async () => {
  // A summary can't be a tool call, so each try at one fails.
  const { told, runs } = await runOnce(ONCE, () => list, list);
  expect(told).toStartWith("This run stopped before it finished.");
  expect(runs).toMatchObject({ result: [{ outcome: "failed", summary: null }] });
});

it("reports a long routine that finished, though Dipper summarized its chat meanwhile", async () => {
  const { told, runs, state } = await runOnce(
    { schedule: "0 9 * * 1" },
    (turn) => (turn < 20 ? list : fauxAssistantMessage("Every app is fine.")),
    SUMMARY,
  );
  expect(told).toContain("Every app is fine.");
  expect(runs).toMatchObject({ result: [{ outcome: "ran", error: null }] });
  expect(state).toBe("active");
});

it("each reader can return to a private chat about the same approval without sharing its contents", async () => {
  const { run, agent, as, stores } = await open({ responses: [] });
  const item = await run(
    "inbox.request",
    { to: "@sam", commands: [{ command: "pin.add", input: { app: "weekly-sales" } }] },
    InboxItem,
  );
  const input = { id: item.id };
  const { id } = await run("inbox.discuss", input, Started);
  expect(await run("inbox.discuss", input, Started)).toEqual({ id });
  expect(await agent.get(SAM, id)).toBeUndefined();
  const other = await runCommand("inbox.discuss", input, await as(SAM));
  if (!other.ok) {
    throw new Error(other.error.message);
  }
  const chat = Value.Parse(Started, other.result);
  expect(chat.id).not.toBe(id);
  expect(await agent.get(MAYA, chat.id)).toBeUndefined();
  expect((await agent.get(MAYA, id))?.history).toMatchObject([{ type: "dipper" }]);
  expect(await run("inbox.get", input, InboxItem)).toEqual(item);
  expect(await stores.inbox.list(SAM)).toMatchObject([{ unread: true, version: item.version }]);
  expect((await runCommand("inbox.discuss", input, await as("dev@acme.com"))).ok).toBe(false);
});
