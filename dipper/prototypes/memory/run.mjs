// node prototypes/memory/run.mjs <scenario> [--people N] [--read-workers N] [--minutes N] [--env JSON] [--node-args JSON]
import { parseArgs } from "node:util";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { OUT, PEOPLE, cubeHeap, cubeSnapshot, log, heapEvery, phase, prepareRepo, probe, sleep, startWeb, stopWeb } from "./lib.mjs";
import { startModelServer } from "./model-server.mjs";
import { recordPages } from "./pages.mjs";
import { act, everything, openPage, steps } from "./work.mjs";

const { values, positionals: [scenario] } = parseArgs({
  allowPositionals: true,
  options: {
    people: { type: "string", default: "10" }, "read-workers": { type: "string", default: "0" },
    minutes: { type: "string", default: "8" }, env: { type: "string", default: "{}" },
    "node-args": { type: "string", default: "[]" }, only: { type: "string" }, quick: { type: "boolean", default: false },
    "cube-snapshots": { type: "boolean", default: false },
  },
});
const web = { readWorkers: Number(values["read-workers"]), env: JSON.parse(values.env), nodeArgs: JSON.parse(values["node-args"]) };
const minutes = (n) => (values.quick ? n * 6_000 : n * 60_000);

const sampler = spawn("sudo", ["-E", process.execPath, join(import.meta.dirname, "sampler.mjs"), join(OUT, "web.pid"), join(OUT, "samples.jsonl"), "1000"], { stdio: "inherit" });
const model = await startModelServer();
prepareRepo();
const stopHeap = new AbortController();

/** A small seeded generator, so each repeat asks for the same things in the same order. */
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

async function load(count, ms, pages) {
  const until = Date.now() + ms;
  await Promise.all(PEOPLE.slice(0, count).map(async (user, i) => {
    const random = seeded(1000 + i);
    await sleep(random() * 5000);
    while (Date.now() < until) {
      try { await act(user, pages, random); } catch (error) { if (!/busy/i.test(error.message)) log("act", user.email, error.message.slice(0, 200)); }
      await sleep(2000 + random() * 6000);
    }
  }));
}

/** Idle for long enough that every idle timer has run out (the longest is ten minutes). */
async function after() {
  await phase("after 1 min", () => sleep(minutes(1)));
  await phase("after 12 min", () => sleep(minutes(11)));
  await phase("after gc", async () => { await probe?.collect(); await cubeHeap(true).catch(() => {}); await sleep(8000); });
}

async function main() {
  if (scenario === "single") {
    await startWeb(web);
    const pages = await recordPages();
    await stopWeb();
    for (const [name, step] of Object.entries(steps(pages))) {
      if (values.only !== undefined && !name.includes(values.only)) continue;
      await startWeb(web);
      await openPage("maya@acme.com", pages.editor["/"]);
      await sleep(8000);
      await phase(`before: ${name}`, () => sleep(5000));
      await phase(name, step);
      await sleep(20_000);
      await phase(`left: ${name}`, () => sleep(5000));
      await stopWeb();
    }
    return;
  }
  if (scenario === "idle") {
    const startMs = await startWeb({ ...web, inspector: false });
    await phase("idle, no inspector", () => sleep(minutes(3)), { startMs });
    await stopWeb();
    await startWeb(web);
    await phase("idle", () => sleep(minutes(3)));
    await phase("idle after gc", async () => { await probe.collect(); await sleep(8000); });
    await stopWeb();
    return;
  }
  // The browser that records the pages is gone, and the server started again, before the load.
  await startWeb(web);
  const pages = await recordPages();
  await stopWeb();
  const startMs = await startWeb(web);
  void heapEvery(1000, stopHeap.signal);
  await phase("idle", () => sleep(minutes(2)), { startMs });
  if (scenario === "many") {
    await phase(`${values.people} people`, () => load(Number(values.people), minutes(Number(values.minutes)), pages));
    await after();
  } else if (scenario === "soak") {
    const every = 5;
    for (let at = every; at <= Number(values.minutes); at += every) {
      await phase(`soak ${at} min`, () => load(Number(values.people), minutes(every), pages));
      // Nobody is asking now, so what stays after a full collection is kept on purpose or leaked.
      await sleep(5000);
      const heap = await probe.collect();
      const cube = await cubeHeap(true).catch((error) => { log("cube heap", error.message); });
      await phase(`soak ${at} min, after gc`, () => sleep(5000), { collected: heap, cube, at });
      if (values["cube-snapshots"] && (at === 5 || at === 10)) await cubeSnapshot(join(OUT, `cube-${at === 5 ? "a" : "b"}.heapsnapshot`));
      if (values["cube-snapshots"]) continue;
      if (at === 15 || at === Number(values.minutes)) await probe.snapshot(join(OUT, `heap-${at === 15 ? "a" : "b"}.heapsnapshot`));
    }
    await after();
  } else if (scenario === "everything") {
    await phase("everything at once", () => everything(pages, PEOPLE, minutes(4) / 1000));
    await after();
  }
  await stopWeb();
}

try {
  await main();
} finally {
  stopHeap.abort();
  for (const [said, n] of model.refusals) log(`refused scripts x${n}`, JSON.stringify(said));
  model.close();
  try { execFileSync("sudo", ["pkill", "-f", "[s]ampler.mjs"], { stdio: "ignore" }); } catch {}
  sampler.kill();
}
process.exit(0);
