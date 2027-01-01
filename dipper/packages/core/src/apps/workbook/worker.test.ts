import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { BroadcastChannel } from "node:worker_threads";
import { expect, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { rejectionOf } from "../../../../../scripts/test/rejection.ts";
import { readyWorkers, workbookWorker } from "./worker.ts";

const NOT_STARTED = "Couldn’t start the spreadsheet calculator. Try again.";

const LIMITS = { startMs: 10_000, runMs: 10_000, idleMs: 60_000 };

const codeUrl = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`);

/**
 * A worker that takes `loadMs` to load, and fails to if there is a file `broken` by then. It
 * answers a job with its thread, and tells `loaded` its thread once it has loaded.
 */
function fakeWorker({ loadMs = 0, broken = "" } = {}) {
  const name = randomUUID();
  const url = codeUrl(`
    import { existsSync } from "node:fs";
    import { BroadcastChannel, parentPort, threadId } from "node:worker_threads";
    await new Promise((resolve) => setTimeout(resolve, ${String(loadMs)}));
    const channel = new BroadcastChannel(${JSON.stringify(name)});
    const failed = existsSync(${JSON.stringify(broken)});
    channel.postMessage(failed ? 0 : threadId);
    channel.close();
    if (failed) throw new Error("No engine");
    parentPort.once("message", (job) => {
      if (job.crash) throw new Error("Out of memory");
      if (job.beats) for (;;) Atomics.add(job.beats, 0, 1);
      parentPort.postMessage(threadId);
    });
    parentPort.postMessage({ ready: true });`);
  const heard: number[] = [];
  let wake = Promise.withResolvers<undefined>();
  const channel = new BroadcastChannel(name);
  channel.unref();
  channel.onmessage = ({ data }: { data: unknown }) => {
    heard.push(Value.Parse(Type.Integer(), data));
    wake.resolve(undefined);
  };
  return {
    url,
    /** The thread of the next worker to load, or 0 for one that failed to. */
    loaded: async (): Promise<number> => {
      for (;;) {
        const thread = heard.shift();
        if (thread !== undefined) {
          return thread;
        }
        await wake.promise;
        wake = Promise.withResolvers<undefined>();
      }
    },
  };
}

const job = (data: unknown = {}, signal?: AbortSignal) => ({
  data,
  parse: (raw: unknown) => Value.Parse(Type.Integer(), raw),
  signal,
});

/** A job that never ends, and counts up while it runs. */
function endless() {
  const beats = new Int32Array(new SharedArrayBuffer(4));
  return {
    data: { beats },
    started: async () => {
      while (Atomics.load(beats, 0) === 0) {
        await Bun.sleep(5);
      }
    },
    stopped: async () => {
      const before = Atomics.load(beats, 0);
      await Bun.sleep(50);
      return Atomics.load(beats, 0) === before;
    },
  };
}

test("the loaded worker stops after it has been idle", async () => {
  const { url, loaded } = fakeWorker();
  const workers = readyWorkers(url, { ...LIMITS, idleMs: 100 });
  await workers.run(job());
  await loaded();
  const spare = await loaded();
  await Bun.sleep(300);
  expect(await workers.run(job())).not.toBe(spare);
});

test("a caller that stops waiting stops the worker, loading or running", async () => {
  const workers = readyWorkers(fakeWorker({ loadMs: 200 }).url, LIMITS);
  const { data, started, stopped } = endless();
  const early = new AbortController();
  const loading = rejectionOf(workers.run(job(data, early.signal)));
  early.abort();
  expect(await loading).toMatchObject({ code: "upstream" });
  const late = new AbortController();
  const running = rejectionOf(workers.run(job(data, late.signal)));
  await started();
  late.abort();
  expect(await running).toMatchObject({ code: "upstream" });
  expect(await stopped()).toBe(true);
  expect(await workers.run(job())).toBeGreaterThan(0);
});

test("a worker that can't start says so, and doesn't blame the formulas", async () => {
  const broken = codeUrl('throw new Error("No engine");');
  const never = codeUrl("setInterval(() => undefined, 1000);");
  for (const url of [broken, never]) {
    const workers = readyWorkers(url, { ...LIMITS, startMs: 500 });
    expect(await rejectionOf(workers.run(job()))).toMatchObject({
      code: "upstream",
      message: NOT_STARTED,
    });
  }
  expect(await rejectionOf(workbookWorker(broken, job()))).toMatchObject({ message: NOT_STARTED });
});

test.each([
  ["at once", ""],
  ["500 ms later", "await new Promise((resolve) => setTimeout(resolve, 500));"],
  [
    "after someone left while it loaded",
    `const left = new AbortController();
    const abandoned = workers.run({ ...job, signal: left.signal });
    left.abort();
    await abandoned.catch(() => undefined);`,
  ],
])(
  "an idle worker lets the process end, %s",
  (_when, then) => {
    const { url } = fakeWorker({ loadMs: 100 });
    const script = `
    import { readyWorkers } from ${JSON.stringify(import.meta.resolve("./worker.ts"))};
    const workers = readyWorkers(new URL(${JSON.stringify(url.href)}));
    const job = { data: {}, parse: () => undefined, signal: undefined };
    await workers.run(job);
    ${then}
    console.log("done");`;
    const { status, stdout, stderr } = spawnSync(
      "node",
      ["--input-type=module", "--eval", script],
      { encoding: "utf8", timeout: 15_000 },
    );
    expect({ status, stdout, stderr }).toEqual({ status: 0, stdout: "done\n", stderr: "" });
  },
  20_000,
);
