// Several changes allowed in one answer: which still run once an earlier one failed.
import { expect, it } from "bun:test";
import { advance } from "../kernel/steps.ts";
import { answer, start } from "../kernel/runs.ts";
import { isOver } from "../kernel/schema.ts";
import { memoryWork } from "../kernel/store.ts";
import type { Caller } from "../kernel/types.ts";
import { openWork } from "../tasks/open.ts";
import { chatTasks } from "./allowed.ts";
import type { AllowedWrite, Ended } from "./approvals.ts";

const MAYA = "maya@acme.com";
const by: Caller = { person: MAYA, via: "person" };
const call = (command: string, load: string) => ({
  command,
  input: JSON.stringify({ from: "2025-01-01", load }),
});

/** What ran, and what the chat was told, when moving the first day fails. */
async function allowed(calls: AllowedWrite["calls"]) {
  const ran: string[] = [];
  const told: (readonly Ended[])[] = [];
  const tasks = chatTasks({
    run: async (_person, _conversation, { command }) => {
      ran.push(command);
      return Promise.resolve({ ok: command !== "load.history.extend", result: "" });
    },
    tell: async (_person, _write, ended) => {
      told.push(ended);
      return Promise.resolve();
    },
  });
  const k = {
    ...openWork({ repoDir: "", work: memoryWork(), now: () => new Date() }, tasks),
    person: async () => Promise.resolve({ name: MAYA, admin: false }),
  };
  const questions = [{ header: "Permission", question: "Make these changes?", options: [] }];
  const input = { conversation: "1", owner: MAYA, set: "a", questions, calls, answers: [] };
  const shown = { words: "Make these changes?", target: "" };
  const id = await start(k, by, { task: "command:chat.allowed", input, key: "a", shown });
  await answer(k, by, id, { yes: true, seen: (await k.store.read(id))?.question?.seen ?? "" });
  for (let step = 0; step < 6; step++) {
    await advance(k, id);
    const next = (await k.store.children(id)).find((child) => !isOver(child));
    await (next && advance(k, next.id));
  }
  return { ran, told };
}

it("loads no days when their new first day wasn't saved", async () => {
  const calls = [call("load.history.extend", "shopify"), call("load.history.start", "shopify")];
  const { ran, told } = await allowed(calls);
  expect(ran).toEqual(["load.history.extend"]);
  expect(told).toEqual([[{ ok: false, result: "" }]]);
});

it("goes on with a change that doesn't build on the one that failed", async () => {
  const calls = [call("load.history.extend", "shopify"), call("load.history.start", "klaviyo")];
  expect((await allowed(calls)).ran).toEqual(["load.history.extend", "load.history.start"]);
});
