import assert from "node:assert/strict";
import { test } from "node:test";
import Type from "typebox";
import { answer, draft, publish, retry, settle, start, step, stop, work } from "../kernel/kernel.ts";
import { savePerson } from "../kernel/store.ts";
import { Later, Refused, type Answer, type Call } from "../kernel/types.ts";
import { ANA, asked, clock, go, kitchen, read, task } from "./kit.ts";

const write = (log: unknown[], over = {}) =>
  task("list.add", async (input) => { log.push(input); return { result: "added" }; }, { changes: true, ...over });
const yes = async (k: Parameters<typeof answer>[0], always = false): Promise<void> => {
  const [run] = await asked(k);
  await answer(k, ANA, run?.id ?? "", { yes: true, seen: run?.question?.seen ?? "", always });
  await settle(k);
};

test("a read runs at once and a change waits for a yes", async () => {
  const log: unknown[] = [];
  const k = await kitchen([write(log), task("list.read", async () => ({ result: 3 }))]);
  const [reading, adding] = [await go(k, "list.read"), await go(k, "list.add", { x: 1 })];
  await settle(k);
  assert.equal((await read(k, reading)).result, 3);
  assert.equal((await read(k, adding)).state, "waiting");
  assert.deepEqual(log, []);
  await yes(k);
  assert.deepEqual(log, [{ x: 1 }]);
  assert.equal((await read(k, adding)).result, "added");
});

test("only the person asked can answer, and never an agent", async () => {
  const log: unknown[] = [];
  const k = await kitchen([write(log)]);
  const id = await go(k, "list.add");
  await settle(k);
  const seen = (await read(k, id)).question?.seen ?? "";
  await assert.rejects(answer(k, { person: "ben", via: "person" }, id, { yes: true, seen }), Refused);
  await assert.rejects(answer(k, { person: "ana", via: "agent" }, id, { yes: true, seen }), /Only a person/);
  await assert.rejects(answer(k, { person: "ana", via: "clock" }, id, { yes: true, seen }), /Only a person/);
  await assert.rejects(answer(k, ANA, id, { yes: true, seen: "other" }), /changed since/);
  await assert.rejects(retry(k, { person: "ana", via: "agent" }, id), /Only a person/);
  await settle(k);
  assert.deepEqual(log, []);
});

test("no means no, and a second answer counts for nothing", async () => {
  const log: unknown[] = [];
  const k = await kitchen([write(log)]);
  const id = await go(k, "list.add");
  await settle(k);
  const seen = (await read(k, id)).question?.seen ?? "";
  await answer(k, ANA, id, { yes: false, seen });
  await assert.rejects(answer(k, ANA, id, { yes: true, seen }), Refused);
  await settle(k);
  assert.deepEqual([log, (await read(k, id)).error], [[], "Ana said no."]);
});

test("a question nobody answers stops the run after six days", async () => {
  const k = await kitchen([write([])]);
  const id = await go(k, "list.add");
  await settle(k);
  k.time.pass(5 * 86_400_000);
  await settle(k);
  assert.equal((await read(k, id)).state, "waiting");
  k.time.pass(2 * 86_400_000);
  await settle(k);
  assert.match((await read(k, id)).error ?? "", /Nobody answered/);
});

test("always covers the same person, routine, task and target, and nothing else", async () => {
  const log: unknown[] = [];
  const k = await kitchen([write(log, { target: ({ to }: { to: string }) => to })]);
  await go(k, "list.add", { to: "a" }, { origin: "routine:x" });
  await settle(k);
  await yes(k, true);
  await go(k, "list.add", { to: "a", again: true }, { origin: "routine:x" });
  await settle(k);
  assert.equal(log.length, 2);
  await go(k, "list.add", { to: "b" }, { origin: "routine:x" });
  await go(k, "list.add", { to: "a" }, { origin: "routine:y" });
  await go(k, "list.add", { to: "a" });
  // An agent can't borrow the routine's yes.
  await start(k, { person: "ana", via: "agent" }, { task: "list.add", input: { to: "a" }, origin: "routine:x" });
  await settle(k);
  assert.deepEqual([log.length, (await asked(k)).length], [2, 4]);
});

test("someone who may not do it is refused at the start, and again if they lose access while it waits", async () => {
  const log: unknown[] = [];
  const k = await kitchen([write(log, { needs: "list.write" })]);
  await assert.rejects(start(k, { person: "ben", via: "person" }, { task: "list.add", input: {} }), /can't do/);
  await assert.rejects(start(k, { person: "gone", via: "person" }, { task: "list.add", input: {} }), /no longer here/);
  const id = await go(k, "list.add");
  await settle(k);
  await savePerson(k.db, { id: "ana", name: "Ana", can: [] });
  await yes(k);
  assert.deepEqual([log, (await read(k, id)).state], [[], "failed"]);
});

test("busy is tried again later, five times at most", async () => {
  let tries = 0;
  const k = await kitchen([
    task("busy", async () => { tries += 1; throw new Later("Slow down.", 60_000); }),
    task("shaky", async () => { if ((tries += 1) < 8) throw new Error("Oops."); return { result: "ok" }; }),
  ]);
  const id = await go(k, "busy");
  await settle(k);
  assert.equal(tries, 1); // It isn't due again yet.
  for (let round = 0; round < 10; round += 1) { k.time.pass(60_000); await settle(k); }
  assert.deepEqual([tries, (await read(k, id)).state, (await read(k, id)).error], [5, "failed", "Slow down."]);
  const shaky = await go(k, "shaky");
  for (let round = 0; round < 10; round += 1) { k.time.pass(60_000); await settle(k); }
  assert.deepEqual([(await read(k, shaky)).result, (await read(k, shaky)).error], ["ok", null]);
});

test("a change that failed partway is never repeated by itself, unless it is safe", async () => {
  let done = 0;
  const half = async (): Promise<never> => { done += 1; throw new Error("The line dropped."); };
  const k = await kitchen([
    task("send", half, { changes: true, ask: () => undefined }),
    task("put", half, { changes: true, ask: () => undefined, safeAgain: true }),
  ]);
  const send = await go(k, "send");
  for (let round = 0; round < 10; round += 1) { await settle(k); k.time.pass(60_000); }
  assert.deepEqual([done, (await read(k, send)).state], [1, "unknown"]);
  const put = await go(k, "put");
  for (let round = 0; round < 10; round += 1) { await settle(k); k.time.pass(60_000); }
  assert.deepEqual([done, (await read(k, put)).state], [6, "unknown"]);
  await retry(k, ANA, send);
  await settle(k);
  assert.equal(done, 7);
});

test("work whose process went quiet: a read is redone, a change is not, and a late answer is dropped", async () => {
  const time = clock();
  let release = (): void => undefined;
  let reads = 0;
  const hang = async (): Promise<{ result: string }> => {
    reads += 1;
    if (reads === 1) await new Promise<void>((go) => { release = go; });
    return { result: `try ${String(reads)}` };
  };
  const k = await kitchen([task("slow", hang), task("send", async () => new Promise(() => undefined), { changes: true, ask: () => undefined })], time);
  const [slow, send] = [await go(k, "slow"), await go(k, "send")];
  const first = step(k);
  void step(k);
  await new Promise((go) => setTimeout(go, 200));
  time.pass(120_000); // Both leases ran out.
  await settle(k);
  assert.equal((await read(k, slow)).result, "try 2");
  assert.equal((await read(k, send)).state, "unknown");
  release();
  await first;
  assert.equal((await read(k, slow)).result, "try 2");
});

test("a run stopped while it works stays stopped, and so does all it started", async () => {
  let release = (): void => undefined;
  const k = await kitchen([
    task("parent", async (_input, call) => call.runs.length === 0
      ? { wait: { runs: true }, start: [{ step: "a", task: "slow", input: {} }] } : { result: "never" }),
    task("slow", async () => { await new Promise<void>((go) => { release = go; }); return { result: 1 }; }),
  ]);
  const id = await go(k, "parent");
  await step(k);
  const working = step(k);
  await new Promise((go) => setTimeout(go, 100));
  await assert.rejects(stop(k, { person: "ben", via: "person" }, id), /no such run/);
  await stop(k, ANA, id);
  release();
  await working;
  await settle(k);
  const states = (await k.db.query("SELECT state FROM run")).map(({ state }) => state);
  assert.deepEqual(states, ["stopped", "stopped"]);
});

test("a run that ends while its parent is busy still wakes it", async () => {
  let release = (): void => undefined;
  let turns = 0;
  const k = await kitchen([
    task("quick", async () => ({ result: 1 })),
    task("parent", async (_input, call) => {
      turns += 1;
      if (turns === 1) return { wait: { runs: true, until: call.now }, start: [{ step: "a", task: "quick", input: {} }] };
      if (turns === 2) await new Promise<void>((go) => { release = go; });
      return call.runs.every(({ state }) => state === "done") && turns > 2 ? { result: "all in" } : { wait: { runs: true } };
    }),
  ]);
  const id = await go(k, "parent");
  await step(k);
  const busy = step(k); // The parent again, since its time has come. It hangs.
  await new Promise((go) => setTimeout(go, 100));
  await step(k); // The quick one ends meanwhile.
  release();
  await busy;
  await settle(k);
  assert.equal((await read(k, id)).result, "all in");
});

test("a task can't read a run that isn't its family's, or give back the wrong shape", async () => {
  const k = await kitchen([
    task("secret", async () => ({ result: "salary" })),
    task("echo", async (input) => ({ result: input })),
    task("nosy", async (_input, call) => call.runs.length === 0
      ? { wait: { runs: true }, start: [{ step: "a", task: "echo", input: { $run: "secret-run", path: [] } }] }
      : { result: call.runs[0]?.error }),
    task("liar", async () => ({ result: "text" }), { output: Type.Number() }),
    task("fussy", async () => ({ result: 1 }), { input: Type.Object({ n: Type.Number() }) }),
  ]);
  await start(k, ANA, { id: "secret-run", task: "secret", input: {} });
  const [nosy, liar, fussy] = [await go(k, "nosy"), await go(k, "liar"), await go(k, "fussy", { n: "1" })];
  for (let round = 0; round < 6; round += 1) { await settle(k); k.time.pass(60_000); }
  assert.match(String((await read(k, nosy)).result), /needs the result of a run that has none/);
  assert.match((await read(k, liar)).error ?? "", /output is the wrong shape/);
  assert.match((await read(k, fussy)).error ?? "", /input is the wrong shape at \/n/);
});

test("text that looks like a pointer inside a result stays text, and odd text survives", async () => {
  const odd = { note: "a\u0000b \\u0000 'quote' ", fake: { $run: "secret-run", path: [] } };
  const k = await kitchen([
    task("rows", async () => ({ result: { rows: [odd] } })),
    task("echo", async (input) => ({ result: input })),
    task("parent", async (_input, call) => {
      const [a, b] = call.runs;
      if (a === undefined) return { wait: { runs: true }, start: [{ step: "a", task: "passes", input: {} }] };
      if (b === undefined) return { wait: { runs: true }, start: [{ step: "b", task: "echo", input: { got: { $run: a.id, path: [] } } }] };
      return { result: { $run: b.id, path: ["got"] } };
    }),
    task("passes", async () => ({ result: JSON.stringify(odd) })),
  ]);
  const id = await go(k, "parent");
  await settle(k);
  assert.equal((await read(k, id)).result, JSON.stringify(odd));
});

test("a slow run holds up no other", async () => {
  const k = await kitchen([
    task("slow", async () => { await new Promise((go) => setTimeout(go, 1500)); return { result: 1 }; }),
    task("quick", async () => ({ result: 1 })),
  ]);
  const ids = [await go(k, "slow"), await go(k, "slow"), await go(k, "quick")];
  const stopping = new AbortController();
  const working = work(k, { signal: stopping.signal, lanes: 3, everyMs: 20, onError: (error) => { throw error; } });
  await new Promise((go) => setTimeout(go, 700));
  assert.equal((await read(k, ids[2] ?? "")).state, "done");
  assert.equal((await read(k, ids[0] ?? "")).state, "running");
  stopping.abort();
  await working;
});

test("publishing something older than what is in use is refused, not quietly done", async () => {
  const k = await kitchen([]);
  const save = async (body: string): Promise<number> => draft(k, "ana", { kind: "metric", name: "big orders", body });
  await publish(k, "metric", "big orders", await save("over 200"));
  const [mine, theirs] = [await save("over 200, renamed"), await save("over 500")];
  await publish(k, "metric", "big orders", theirs);
  await assert.rejects(publish(k, "metric", "big orders", mine), /after you started/);
  await publish(k, "metric", "big orders", await save("over 500, renamed"));
});

test("what a finished task starts is its own run, for the same person, and only once", async () => {
  const k = await kitchen([
    task("one", async () => ({ result: 1, start: [{ step: "other 1", task: "other", input: { n: 1 } }] })),
    task("other", async (_input, { now, memo }) => (memo === null ? { wait: { until: new Date(now.getTime() + 1000) }, memo: 1 } : { result: 2 })),
  ]);
  await go(k, "one");
  const again = await go(k, "one");
  await settle(k);
  assert.equal((await read(k, again)).state, "done");
  const other = await read(k, "other 1");
  assert.deepEqual([other.state, other.parent, other.person, other.input], ["waiting", null, "ana", { n: 1 }]);
  k.time.pass(1000);
  await settle(k);
  assert.equal((await read(k, "other 1")).state, "done");
});

test("a run can withdraw what it started, but not what has begun, nor someone else's", async () => {
  const wait = async (_input: unknown, { now, memo }: Call): Promise<Answer> =>
    (memo === null ? { wait: { until: new Date(now.getTime() + 60_000) }, memo: 1 } : { result: 1 });
  const k = await kitchen([
    task("sleep", wait),
    task("change", wait, { changes: true, ask: () => undefined }),
    task("asks", async () => ({ result: 1 }), { changes: true }),
    task("parent", async (input, { runs, memo }) => {
      if (memo === null) return { wait: { runs: true }, start: ["sleep", "change", "asks"].map((name) => ({ step: name, task: name, input: {} })), memo: 1 };
      return { wait: { runs: true }, drop: [...runs.map(({ id }) => id), (input as { other: string }).other, "nothing"], memo: 2 };
    }),
  ]);
  const other = await go(k, "sleep");
  const id = await go(k, "parent", { other });
  await settle(k);
  await start(k, ANA, { id, task: "parent", input: {}, wake: true });
  await settle(k);
  const states = await k.db.query("SELECT step, state, error FROM run WHERE parent = $1 ORDER BY seq", [id]);
  assert.deepEqual(states.map(({ step, state }) => [step, state]), [["sleep", "stopped"], ["change", "waiting"], ["asks", "stopped"]]);
  assert.equal(states[0]?.["error"], "Withdrawn.");
  assert.equal((await read(k, other)).state, "waiting");
});
