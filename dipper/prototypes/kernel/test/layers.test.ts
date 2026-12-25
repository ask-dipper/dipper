import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, draft, publish, retry, settle, stop } from "../kernel/kernel.ts";
import { problemsIn, type Workflow } from "../layers/workflow.ts";
import { midnight, nextWeekly } from "../time.ts";
import { message } from "../tasks/message.ts";
import { ANA, asked, clock, go, kitchen, read, stepOf, task } from "./kit.ts";
import type { Kernel } from "../kernel/kernel.ts";

const DAY = 86_400_000;
const MONDAYS = { weekday: 1, hour: 9, minute: 0, timezone: "America/New_York" };
const put = async (k: Kernel, kind: string, name: string, body: unknown): Promise<void> =>
  publish(k, kind, name, await draft(k, "ana", { kind, name, body }));
const flow = async (k: Kernel, steps: Workflow["steps"], output = "last"): Promise<void> =>
  put(k, "workflow", "w", { title: "W", steps, output: { $from: output } });
const run = async (k: Kernel, input = {}): Promise<string> => go(k, "workflow.run", { name: "w", input });
const echo = task("echo", async (input) => ({ result: input }));

test("steps pass values on, and one left out gives null", async () => {
  const k = await kitchen([echo]);
  await flow(k, [
    { id: "a", task: "echo", input: { n: { $from: "input.n" }, rows: [1, 2] } },
    { id: "b", task: "echo", when: { $from: "a.n", atLeast: 10 }, input: "big" },
    { id: "c", task: "echo", when: { $from: "a.n", below: 10 }, input: "small" },
    { id: "last", task: "echo", input: { rows: { $from: "a.rows" }, b: { $from: "b" }, c: { $from: "c" } } },
  ]);
  const [few, many] = [await run(k, { n: 3 }), await run(k, { n: 30 })];
  await settle(k);
  assert.deepEqual((await read(k, few)).result, { rows: [1, 2], b: null, c: "small" });
  assert.deepEqual((await read(k, many)).result, { rows: [1, 2], b: "big", c: null });
});

test("mistakes in a workflow are named before it runs", () => {
  const steps = [{ id: "a", task: "nope", input: { x: { $from: "later.y" } } }, { id: "a", task: "echo", input: 1 }];
  const found = problemsIn({ title: "W", steps, output: { $from: "gone" } }, new Map([["echo", 1]]));
  assert.equal(found.length, 4);
});

test("a failed step ends the workflow, and trying again keeps what was done", async () => {
  let reads = 0;
  let broken = true;
  const k = await kitchen([
    task("read", async () => ({ result: (reads += 1) })),
    task("send", async (input) => { if (broken) throw new Error("No line."); return { result: input }; }, { changes: true, ask: () => undefined }),
  ]);
  await flow(k, [{ id: "a", task: "read", input: 0 }, { id: "last", task: "send", input: { $from: "a" } }]);
  const id = await run(k);
  await settle(k);
  assert.match((await read(k, id)).error ?? "", /^last: No line/);
  broken = false;
  await retry(k, ANA, id);
  await settle(k);
  assert.deepEqual([reads, (await read(k, id)).result], [1, 1]);
});

test("an edit doesn't change a run under way, and a changed effect is asked again", async () => {
  const done: unknown[] = [];
  const k = await kitchen([task("send", async (input) => { done.push(input); return { result: input }; }, { changes: true })]);
  await flow(k, [{ id: "a", task: "send", input: "old a" }, { id: "last", task: "send", input: "old b" }]);
  const id = await run(k);
  await settle(k);
  await flow(k, [{ id: "last", task: "send", input: "new" }]);
  for (let round = 0; round < 2; round += 1) {
    const [question] = await asked(k);
    await answer(k, ANA, question?.id ?? "", { yes: true, seen: question?.question?.seen ?? "" });
    await settle(k);
  }
  assert.deepEqual([done, (await read(k, id)).result], [["old a", "old b"], "old b"]);
});

test("a workflow can be a step of another", async () => {
  const k = await kitchen([echo]);
  await put(k, "workflow", "inner", { title: "I", steps: [{ id: "x", task: "echo", input: { $from: "input.v" } }], output: { $from: "x" } });
  await flow(k, [{ id: "last", task: "workflow.run", input: { name: "inner", input: { v: 7 } } }]);
  const id = await run(k);
  await settle(k);
  assert.equal((await read(k, id)).result, 7);
});

test("Monday 9:00 stays 9:00 when the clocks change", () => {
  const next = (after: string): string => nextWeekly(new Date(after), MONDAYS).toISOString();
  assert.equal(next("2026-03-02T14:00:00Z"), "2026-03-09T13:00:00.000Z"); // Spring forward was the 8th.
  assert.equal(next("2026-10-26T13:00:00Z"), "2026-11-02T14:00:00.000Z"); // Back on the 1st.
  assert.equal(next("2026-03-02T13:59:59Z"), "2026-03-02T14:00:00.000Z");
  const gap = { weekday: 0, hour: 2, minute: 30, timezone: "America/New_York" }; // There was no 2:30 that day.
  assert.equal(nextWeekly(new Date("2026-03-07T12:00:00Z"), gap).toISOString().slice(0, 10), "2026-03-08");
  // The week the clocks change has 167 hours, not 168.
  const at = new Date("2026-03-09T13:00:00Z");
  assert.equal(midnight(at, "America/New_York").getTime() - midnight(at, "America/New_York", -7).getTime(), 167 * 3_600_000);
  assert.equal(midnight(at, "Asia/Kolkata").toISOString(), "2026-03-08T18:30:00.000Z");
});

async function weekly(run: Parameters<typeof task>[1], over = {}): Promise<Awaited<ReturnType<typeof kitchen>> & { mail: string[]; id: string }> {
  const mail: string[] = [];
  const time = clock(new Date("2026-02-27T12:00:00Z"));
  const k = await kitchen([task("weekly", run, over)], time);
  const send = message(k.db, (title, body) => mail.push(`${title}: ${body}`));
  (k.tasks as Map<string, unknown>).set(send.name, send);
  await flow(k, [{ id: "last", task: "weekly", input: { $from: "input.at" } }]);
  await put(k, "routine", "r", { title: "Mondays", weekly: MONDAYS, workflow: "w", input: {} });
  const id = await go(k, "routine.run", { name: "r" }, { id: "the routine", origin: "routine:r" });
  await settle(k);
  return Object.assign(k, { mail, id });
}

test("a routine runs once per Monday, and starting it twice makes one", async () => {
  const at: unknown[] = [];
  const k = await weekly(async (input) => { at.push(input); return { result: 1 }; });
  await go(k, "routine.run", { name: "r" }, { id: "the routine" });
  for (let day = 0; day < 15; day += 1) { k.time.pass(DAY); await settle(k); }
  assert.deepEqual(at, ["2026-03-02T14:00:00.000Z", "2026-03-09T13:00:00.000Z"]);
});

test("missed Mondays are each done for their own week, up to four, and the rest are owned up to", async () => {
  const at: unknown[] = [];
  const k = await weekly(async (input) => { at.push(input); return { result: 1 }; });
  k.time.pass(15 * DAY);
  await settle(k);
  assert.deepEqual(at.splice(0), ["2026-03-02T14:00:00.000Z", "2026-03-09T13:00:00.000Z"]);
  k.time.pass(42 * DAY);
  await settle(k);
  assert.deepEqual(at.map((each) => String(each).slice(0, 10)), ["2026-03-30", "2026-04-06", "2026-04-13", "2026-04-20"]);
  assert.match(k.mail.join(), /oldest 2 of the 6/);
});

test("a question left open holds up the next Monday and never doubles it", async () => {
  const k = await weekly(async () => ({ result: 1 }), { changes: true });
  k.time.pass(4 * DAY); // Tuesday.
  await settle(k);
  assert.equal((await asked(k)).length, 1);
  k.time.pass(6.5 * DAY); // The Tuesday after, so the next Monday has come too.
  await settle(k);
  assert.match(k.mail.join(), /Mondays didn't finish.*2026-03-02.*Nobody answered/);
  assert.equal((await asked(k)).length, 1);
});

test("a week that fails is told once and the next still runs", async () => {
  let weeks = 0;
  const k = await weekly(async () => { weeks += 1; if (weeks === 1) throw new Error("Oops."); return { result: 1 }; }, { changes: true, ask: () => undefined });
  for (let day = 0; day < 14; day += 1) { k.time.pass(DAY); await settle(k); }
  assert.deepEqual([weeks, k.mail.length, (await stepOf(k, "last")).state], [2, 1, "done"]);
  await stop(k, ANA, k.id);
  for (let day = 0; day < 14; day += 1) { k.time.pass(DAY); await settle(k); }
  assert.equal(weeks, 2);
});
