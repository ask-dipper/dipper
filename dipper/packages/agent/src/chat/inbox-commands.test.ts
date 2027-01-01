import { setTimeout as sleep } from "node:timers/promises";
import { openSchedule, runCommand } from "@dipper/core";
import { InboxItem } from "@dipper/core/browser";
import { expect, it, onTestFinished } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { Value } from "typebox/value";
import type { Context as PiContext } from "@earendil-works/pi-ai";
import { CONFIG, MAYA, open, SAM, Started } from "../test/conversation.ts";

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
