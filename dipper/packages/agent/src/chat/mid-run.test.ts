// What happens to messages, answers and Dipper's own turns that meet a run which has to stop
// (concept/chat.md#a-run-in-progress), and to answers that wait for another card.
import { contextFor, fixtureRepo, memoryStores, startFakeCube, type Routine } from "@dipper/core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it, onTestFinished } from "bun:test";
import { messageText } from "../content/blocks.ts";
import { testAgent, type TestAgentOptions } from "../test/fixtures.ts";
import { ConversationNotFound } from "../errors.ts";
import type { AgentEvent } from "../types.ts";

const MAYA = "maya@acme.com";
const repoDir = await fixtureRepo();
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const tool = (name: string, args: JsonObject) => fauxToolCall(name, args);
const calls = (...made: ReturnType<typeof tool>[]) =>
  fauxAssistantMessage(made, { stopReason: "toolUse" });
const command = (name: string, input: JsonObject) => tool("run_command", { command: name, input });
/** Gives the agent the pins' rules, so its next pin.add asks. */
const READ_RULES = calls(command("command.describe", { name: "pin.add" }));
const PIN = command("pin.add", { app: "weekly-sales" });
const ASK = tool("ask", {
  questions: [
    {
      question: "Which channel?",
      header: "Channel",
      options: [
        { label: "Online", description: "The online store" },
        { label: "Wholesale", description: "Stockists" },
      ],
      multiSelect: false,
    },
  ],
});
/** A turn whose result is short, so many of them never fill the context. */
const LOOK = command("no.such", {});

/** An open conversation, everything it sent the chat, and what the AI model last read. */
async function open(options: Pick<TestAgentOptions, "models"> = {}) {
  const stores = memoryStores((error) => {
    throw error;
  });
  const writing: { before?: () => Promise<void> } = {};
  const { agent, faux } = await testAgent({
    ...options,
    repoDir,
    apiUrl: cube.cube.apiUrl,
    routines: stores.routines,
    captureContext: async (email) => ({
      ...(await contextFor({ repoDir, cube: cube.cube }, email, { name: "chat" }, { stores })),
      homeDesks: {
        ...stores.homeDesks,
        save: async (...desk) => {
          await writing.before?.();
          return stores.homeDesks.save(...desk);
        },
      },
    }),
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(MAYA);
  const events: AgentEvent[] = [];
  await agent.watch(MAYA, id, (event) => events.push(event));
  const read: Message[][] = [];
  const recorded = Promise.withResolvers<number>();
  return {
    agent,
    faux,
    id,
    events,
    /** How many replies the AI model had given as Dipper's own turn was recorded as finished. */
    recorded: recorded.promise,
    stores,
    /** Runs `before` as an allowed pin is about to be saved. */
    writing,
    /** Each reply, after `before` when it is given, keeping what the AI model read for it. */
    script: (...steps: { reply: ReturnType<typeof calls>; before?: () => Promise<void> }[]) => {
      faux.setResponses(
        steps.map(({ reply, before }): FauxResponseStep => async ({ messages }) => {
          read.push([...messages]);
          await before?.();
          return reply;
        }),
      );
    },
    lastRead: () =>
      (read.at(-1) ?? []).flatMap((m) => (m.role === "system" ? [] : [messageText(m.content)])),
    send: async (text: string) => agent.send(MAYA, id, { text, requestId: text }),
    settled: async () => agent.settled(MAYA, id, { ms: 20_000 }),
    cards: async () => (await agent.get(MAYA, id))?.questions ?? [],
    history: async () => (await agent.get(MAYA, id))?.history ?? [],
    answer: async (card: string, label: string) =>
      agent.answer(MAYA, id, card, [{ question: 0, picked: [label] }]),
    /** Starts a turn of Dipper's own, which joins a run under way as a followed run's note does. */
    remind: async (prompt: string) => {
      const routine: Routine = {
        id: "r1",
        owner: MAYA,
        name: "Reminder",
        kind: "one_off",
        schedule: null,
        runAt: "2026-11-18T14:00:00.000Z",
        prompt,
        skill: null,
        skillInputs: {},
        delivery: "always",
        conversation: id,
        grants: [],
        state: "active",
        pausedReason: null,
        createdAt: "2026-11-18T13:00:00.000Z",
        updatedAt: "2026-11-18T13:00:00.000Z",
        lastRun: null,
        spendUsd: 0,
      };
      const at = new Date("2026-11-18T14:00:00.000Z");
      const onSettled = async () => {
        recorded.resolve(faux.state.callCount);
        return Promise.resolve();
      };
      const run = await agent.routineRunner.start(routine, { requestId: "remind", at, onSettled });
      expect(run).not.toHaveProperty("outcome");
    },
  };
}

const answered = (reply: string) => fauxAssistantMessage(reply);
const repeat = <T>(times: number, make: () => T): T[] => Array.from({ length: times }, make);

it("answers a message that arrives in the round that asks a question, and closes the question", async () => {
  const t = await open();
  t.script(
    { reply: calls(ASK), before: async () => t.send("Use wholesale only.") },
    { reply: answered("Wholesale it is.") },
  );
  await t.send("Revenue?");
  await t.settled();
  expect(t.faux.state.callCount).toBe(2);
  expect(t.lastRead().at(-1)).toBe("Use wholesale only.");
  expect((await t.history()).at(-1)).toMatchObject({ type: "agent", text: "Wholesale it is." });
  expect(await t.cards()).toEqual([]);
});

it("answers a message that arrives in the last allowed turn", async () => {
  const t = await open();
  t.script(
    ...repeat(24, () => ({ reply: calls(LOOK) })),
    { reply: calls(LOOK), before: async () => t.send("And returns?") },
    { reply: answered("Returns fell.") },
  );
  await t.send("Look around.");
  await t.settled();
  expect(t.faux.state.callCount).toBe(26);
  expect(t.events.at(-1)).toEqual({ type: "run_end" });
  expect((await t.history()).at(-1)).toMatchObject({ type: "agent", text: "Returns fell." });
});

it("keeps a turn of Dipper's own that meets a question until the person answers", async () => {
  const t = await open();
  t.script(
    { reply: calls(ASK), before: async () => t.remind("Check the returns.") },
    { reply: answered("Online, and returns fell.") },
  );
  await t.send("Revenue?");
  await t.settled();
  expect(t.faux.state.callCount).toBe(1);
  const [card] = await t.cards();
  await t.answer(card?.id ?? "", "Online");
  await t.settled();
  expect(t.faux.state.callCount).toBe(2);
  const read = t.lastRead().join("\n");
  expect(read).toContain("Check the returns.");
  expect(read).toContain("Channel: Online.");
});

it("goes on with an answer that arrives while a later run asks another question", async () => {
  const t = await open();
  t.script(
    { reply: calls(ASK) },
    {
      reply: calls(ASK),
      before: async () => {
        const [first] = await t.cards();
        await t.answer(first?.id ?? "", "Wholesale");
      },
    },
    {
      reply: answered("Wholesale it is."),
      // Long enough for a wait that ends too early to show.
      before: async () => Bun.sleep(100),
    },
  );
  await t.send("Revenue?");
  await t.settled();
  await t.remind("Check the returns.");
  // The run stops for its question and the next one answers, with no gap for a waiting caller.
  await t.settled();
  expect(t.lastRead().at(-1)).toBe("Channel: Wholesale.");
  expect((await t.history()).at(-1)).toMatchObject({ type: "agent", text: "Wholesale it is." });
  // The later question still waits.
  expect(await t.cards()).toHaveLength(1);
});

it("records a turn of Dipper's own only after the run that goes on from its last allowed turn", async () => {
  const t = await open();
  t.script(
    { reply: calls(ASK) },
    ...repeat(24, () => ({ reply: calls(LOOK) })),
    {
      reply: calls(LOOK),
      before: async () => {
        const [card] = await t.cards();
        await t.answer(card?.id ?? "", "Wholesale");
      },
    },
    { reply: answered("Wholesale it is.") },
  );
  await t.send("Revenue?");
  await t.settled();
  await t.remind("Check the returns.");
  await t.settled();
  expect(await t.recorded).toBe(27);
});

it("tells the agent of an allowed write when the person writes instead of answering the other card", async () => {
  const t = await open();
  t.script(
    { reply: READ_RULES },
    { reply: calls(PIN, ASK) },
    { reply: answered("Weekly sales is pinned.") },
  );
  await t.send("Pin Weekly sales, and show revenue.");
  await t.settled();
  const write = (await t.cards()).find(({ kind }) => kind === "write");
  await t.answer(write?.id ?? "", "Allow");
  expect(await t.stores.homeDesks.pins.list(MAYA)).toHaveLength(1);
  await t.send("What else?");
  await t.settled();
  const last = t.lastRead().at(-1) ?? "";
  expect(last).toStartWith("What else?");
  expect(last).toContain("Dipper ran that exact call once, and it worked.");
  expect((await t.history()).slice(-3)).toMatchObject([
    { type: "answers", sets: [{ kind: "write", answers: [{ picked: ["Allow"] }] }] },
    { type: "person", text: "What else?" },
    { type: "agent" },
  ]);
  expect(await t.cards()).toEqual([]);
});

it("starts no run in a conversation deleted while an allowed write ran", async () => {
  const t = await open();
  t.script({ reply: READ_RULES }, { reply: calls(PIN) }, { reply: answered("Pinned it.") });
  await t.send("Pin Weekly sales.");
  await t.settled();
  const [write] = await t.cards();
  t.writing.before = async () => {
    await t.agent.remove(MAYA, t.id);
  };
  const answer = t.answer(write?.id ?? "", "Allow").catch((error: unknown) => error);
  expect(await answer).toBeInstanceOf(ConversationNotFound);
  expect(await t.stores.homeDesks.pins.list(MAYA)).toHaveLength(1);
  expect(t.events.filter(({ type }) => type === "run_start")).toHaveLength(1);
});

it("stops after 25 turns even when the context is compacted on the way", async () => {
  const t = await open({ models: [{ id: "faux-1", contextWindow: 128_000 }] });
  let summaries = 0;
  t.faux.setResponses(
    repeat(80, () => ({ messages }) => {
      const [prompt] = messages;
      if (prompt?.role === "system" && messageText(prompt.content).includes("summarization")) {
        summaries += 1;
        return answered("Looking around.");
      }
      return fauxAssistantMessage([{ type: "text", text: "Looking. ".repeat(4000) }, LOOK], {
        stopReason: "toolUse",
      });
    }),
  );
  await t.send("Look around.");
  const state = await t.settled();
  expect(summaries).toBeGreaterThan(0);
  expect(t.faux.state.callCount - summaries).toBe(25);
  expect(state.problem).toContain("Dipper stopped after many steps");
  expect(t.events.at(-1)).toEqual({ type: "run_end", stopped: "turn_limit" });
});

it("stops a later run that asks again for a write whose card is still open", async () => {
  const t = await open();
  t.script(
    { reply: READ_RULES },
    { reply: calls(PIN) },
    { reply: calls(PIN) },
    { reply: answered("Kept going.") },
  );
  await t.send("Pin Weekly sales.");
  await t.settled();
  await t.remind("Go on with the pins.");
  await t.settled();
  expect(t.faux.state.callCount).toBe(3);
  expect(await t.cards()).toHaveLength(1);
});

it("opens no second card for a write an open batch already asks about", async () => {
  const t = await open();
  const listed = ["weekly-sales", "products"].map((app) => ({
    command: "pin.add",
    input: { app },
  }));
  t.script(
    { reply: READ_RULES },
    { reply: calls(tool("ask_together", { calls: listed })) },
    { reply: calls(PIN) },
  );
  await t.send("Pin both.");
  await t.settled();
  await t.remind("Go on with the pins.");
  await t.settled();
  expect(await t.cards()).toHaveLength(1);
});
