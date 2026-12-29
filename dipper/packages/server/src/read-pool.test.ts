// How the web server shares reads between its worker threads, and what it does when one hangs,
// ends or talks nonsense. Stand-ins play the threads and the clock.
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { contextFor, fixtureRepo, memoryAudit, runCommand, type UsageEvent } from "@dipper/core";
import { testConfig } from "../test/server-harness.ts";
import { createReadPool } from "./read-pool.ts";
import type { ReadJob, ToReader } from "./read-protocol.ts";
import type { StartThread } from "./read-threads.ts";

/** A clock that stands still until a test moves it. */
function fakeClock() {
  let now = 0;
  let timers: { at: number; every?: number; run: () => void }[] = [];
  const add = (timer: (typeof timers)[number]) => {
    timers.push(timer);
    return () => {
      timers = timers.filter((each) => each !== timer);
    };
  };
  return {
    clock: {
      now: () => now,
      after: (ms: number, run: () => void) => add({ at: now + ms, run }),
      every: (ms: number, run: () => void) => add({ at: now + ms, every: ms, run }),
    },
    pass: async (ms: number) => {
      const end = now + ms;
      for (;;) {
        const [next] = timers.filter(({ at }) => at <= end).toSorted((a, b) => a.at - b.at);
        if (next === undefined) {
          break;
        }
        now = next.at;
        if (next.every === undefined) {
          timers = timers.filter((each) => each !== next);
        } else {
          next.at += next.every;
        }
        next.run();
        await settle();
      }
      now = end;
    },
  };
}

/** Lets what was just resolved run. */
const settle = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** One started thread: what it was sent, and what the test has it say. */
class FakeThread {
  readonly sent: ToReader[] = [];
  stopped = false;
  readonly say: (raw: unknown) => void;
  readonly end: () => void;

  constructor(ears: Parameters<StartThread>[0]) {
    this.say = ears.message;
    this.end = ears.ended;
  }

  /** The ids of the jobs it was asked to run. */
  get jobs(): number[] {
    return this.sent.flatMap((message) => (message.type === "run" ? [message.id] : []));
  }

  types(): string[] {
    return this.sent.map(({ type }) => type);
  }

  answer(id: number, text = "{}", usage: UsageEvent[] = []): void {
    this.say({ type: "answered", id, ok: true, body: new TextEncoder().encode(text), usage });
  }
}

const EVENT: UsageEvent = {
  ...{ at: "2026-11-18T09:00:00.000Z", command: "app.get", person: "sam@acme.com" },
  ...{ surface: "web", app: "weekly-sales", ms: 3, ok: true },
};
const FAILURE = {
  kind: "failed",
  envelope: {
    ok: false,
    error: { code: "upstream", message: "Dipper couldn’t finish this request. Try again." },
  },
};

function poolOf(size: number) {
  const { clock, pass } = fakeClock();
  const threads: FakeThread[] = [];
  const recorded: UsageEvent[] = [];
  const serving: boolean[] = [];
  const pool = createReadPool({
    size,
    thread: (ears) => {
      const thread = new FakeThread(ears);
      threads.push(thread);
      return {
        send: (message) => {
          thread.sent.push(message);
        },
        stop: () => {
          thread.stopped = true;
          thread.end();
        },
      };
    },
    usage: {
      record: (event) => {
        recorded.push(event);
      },
    },
    serving: (yes) => {
      serving.push(yes);
    },
    clock,
  });
  const thread = (index: number): FakeThread => {
    const found = threads[index];
    if (found === undefined) {
      throw new Error(`Only ${String(threads.length)} threads have started.`);
    }
    return found;
  };
  /** Starts the pool, and has each thread say it is ready. */
  const start = () => {
    pool.start();
    for (let index = 0; index < size; index += 1) {
      thread(index).say({ type: "ready" });
    }
  };
  return { pool, pass, threads, thread, recorded, serving, start };
}

const jobFor = (email: string): ReadJob => ({
  ...{ name: "app.list", input: {}, email, surface: { name: "web", via: "session" } },
});
const waits = new AbortController().signal;

/** Asks for a read as the person, and says how it ended once it has. */
function ask(pool: ReturnType<typeof poolOf>["pool"], email = "sam@acme.com", signal = waits) {
  const state: { answer?: unknown; done: Promise<unknown> } = { done: Promise.resolve() };
  state.done = pool.run(jobFor(email), signal).then(
    (answer) => (state.answer = answer),
    (error: unknown) => (state.answer = error),
  );
  return state;
}

let lines: string[];

beforeEach(() => {
  lines = [];
  const keep = (line: unknown) => {
    lines.push(String(line));
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  vi.spyOn(process.stderr, "write").mockImplementation(keep);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const events = () => lines.map((line) => /"event":"([a-z_]+)"/.exec(line)?.[1]);

describe("sharing the work", () => {
  it("starts its threads one at a time, and takes jobs from the first", () => {
    const { pool, threads, thread, serving } = poolOf(2);
    expect(pool.ready()).toBe(false);
    pool.start();
    expect(threads).toHaveLength(1);
    expect(pool.ready()).toBe(false);
    thread(0).say({ type: "ready" });
    expect(pool.ready()).toBe(true);
    expect(threads).toHaveLength(2);
    expect(serving).toEqual([true]);
  });

  it("gives a job to the thread with the fewest", async () => {
    const { pool, thread, start } = poolOf(2);
    start();
    ask(pool);
    ask(pool);
    ask(pool);
    await settle();
    expect(thread(0).jobs).toEqual([1, 3]);
    expect(thread(1).jobs).toEqual([2]);
    thread(0).answer(1);
    thread(0).answer(3);
    ask(pool);
    await settle();
    expect(thread(0).jobs).toEqual([1, 3, 4]);
  });

  it("hands back the answer's bytes, and records the call in the main thread's log", async () => {
    const { pool, thread, recorded, start } = poolOf(1);
    start();
    const asked = ask(pool);
    await settle();
    thread(0).answer(1, '{"ok":true}', [EVENT]);
    await asked.done;
    expect(asked.answer).toMatchObject({ kind: "answered", ok: true });
    const { answer } = asked;
    const body = answer instanceof Object && "body" in answer ? answer.body : undefined;
    expect(body instanceof Uint8Array && new TextDecoder().decode(body)).toBe('{"ok":true}');
    expect(recorded).toEqual([EVENT]);
  });

  it("keeps one person's many reads from taking every place", async () => {
    const { pool, thread, start } = poolOf(1);
    start();
    for (let count = 0; count < 70; count += 1) {
      ask(pool, "dev@acme.com");
    }
    ask(pool, "sam@acme.com");
    await settle();
    const people = thread(0).sent.flatMap((message) =>
      message.type === "run" ? [message.job.email] : [],
    );
    expect(people).toEqual([...Array.from({ length: 64 }, () => "dev@acme.com"), "sam@acme.com"]);
  });

  it("refuses one more read than may wait", async () => {
    const { pool, start } = poolOf(1);
    start();
    for (let count = 0; count < 64 + 256; count += 1) {
      ask(pool);
    }
    expect((await rejectionOf(pool.run(jobFor("sam@acme.com"), waits))).message).toBe(
      "Dipper is busy with other work. Try again in a moment.",
    );
  });

  it("has every thread stop joining reads from before a change to the client repo", async () => {
    const { thread, start } = poolOf(2);
    start();
    const config = testConfig({ repoDir: await fixtureRepo() });
    const context = await contextFor(config, "priya@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    expect(
      await runCommand("hub.remove", { hub: "sales" }, { ...context, audit: memoryAudit() }),
    ).toMatchObject({ ok: true });
    expect(thread(0).types()).toEqual(["repo-changed"]);
    expect(thread(1).types()).toEqual(["repo-changed"]);
  });
});

describe("someone who stops waiting", () => {
  it("leaves the line before their read starts", async () => {
    const { pool, thread, start } = poolOf(1);
    start();
    for (let count = 0; count < 64; count += 1) {
      ask(pool);
    }
    const stop = new AbortController();
    const asked = ask(pool, "sam@acme.com", stop.signal);
    stop.abort();
    await asked.done;
    expect(asked.answer).toBeInstanceOf(Error);
    thread(0).answer(1);
    await settle();
    expect(thread(0).jobs).toHaveLength(64);
  });

  it("has the thread stop their read, which counts until it ends", async () => {
    const { pool, thread, start } = poolOf(2);
    start();
    const stop = new AbortController();
    const asked = ask(pool, "sam@acme.com", stop.signal);
    await settle();
    stop.abort();
    expect(thread(0).types()).toEqual(["run", "abort"]);
    ask(pool);
    await settle();
    expect(thread(1).jobs).toEqual([2]);
    thread(0).answer(1);
    await asked.done;
  });
});

describe("a read that a thread can't finish", () => {
  it("goes back to the main thread when it needs it, unrecorded", async () => {
    const { pool, thread, recorded, start } = poolOf(1);
    start();
    const asked = ask(pool);
    await settle();
    thread(0).say({ type: "needs-main", id: 1 });
    await asked.done;
    expect(asked.answer).toEqual({ kind: "needs-main" });
    expect(recorded).toEqual([]);
  });

  it("is a crash when the command threw, with what a log line may say", async () => {
    const { pool, thread, recorded, start } = poolOf(1);
    start();
    const asked = ask(pool);
    await settle();
    const usage = [{ ...EVENT, ok: false }];
    const error = {
      error: "TypeError",
      release: "1.2.3",
      command: "app.get",
      reference: "r1",
      at: "packages/core/src/a.ts:12",
    };
    thread(0).say({ type: "crashed", id: 1, error, usage });
    await asked.done;
    expect(asked.answer).toEqual({ kind: "crashed", error });
    expect(recorded).toEqual(usage);
  });

  it("runs once more on another thread when its own ends", async () => {
    const { pool, thread, start } = poolOf(2);
    start();
    const asked = ask(pool);
    await settle();
    thread(0).end();
    await settle();
    expect(thread(1).jobs).toEqual([2]);
    thread(1).answer(2);
    await asked.done;
    expect(asked.answer).toMatchObject({ kind: "answered" });
  });

  it("fails when the second thread ends too, and never runs on the main thread", async () => {
    const { pool, pass, thread, start } = poolOf(1);
    start();
    const asked = ask(pool);
    await settle();
    thread(0).end();
    await pass(1000);
    thread(1).say({ type: "ready" });
    await settle();
    expect(thread(1).jobs).toEqual([2]);
    thread(1).end();
    await asked.done;
    expect(asked.answer).toEqual(FAILURE);
  });

  it("fails when no other thread starts soon", async () => {
    const { pool, pass, thread, start } = poolOf(1);
    start();
    const asked = ask(pool);
    await settle();
    thread(0).end();
    await settle();
    await pass(10_000);
    await asked.done;
    expect(asked.answer).toEqual(FAILURE);
  });
});

describe("threads that end", () => {
  it("are replaced after 1 second, then 2, then 4, while the others serve", async () => {
    const { pool, pass, threads, thread, serving, start } = poolOf(2);
    start();
    thread(0).end();
    expect(pool.ready()).toBe(true);
    await pass(999);
    expect(threads).toHaveLength(2);
    await pass(1);
    expect(threads).toHaveLength(3);
    thread(2).end();
    await pass(1999);
    expect(threads).toHaveLength(3);
    await pass(1);
    expect(threads).toHaveLength(4);
    expect(serving).toEqual([true]);
  });

  it("aren't replaced for 5 minutes after 5 in one, and the main thread serves", async () => {
    const { pool, pass, threads, thread, serving, start } = poolOf(1);
    start();
    for (let index = 0; index < 5; index += 1) {
      thread(index).end();
      await pass(index === 4 ? 0 : 8000);
    }
    expect(pool.ready()).toBe(false);
    expect(serving).toEqual([true, false]);
    expect(events().at(-1)).toBe("read_workers_paused");
    await pass(5 * 60_000 - 1);
    expect(threads).toHaveLength(5);
    await pass(1);
    expect(threads).toHaveLength(6);
    thread(5).say({ type: "ready" });
    expect(pool.ready()).toBe(true);
    expect(serving).toEqual([true, false, true]);
  });

  it("are stopped once they say nothing for 30 seconds", async () => {
    const { pass, thread, start } = poolOf(2);
    start();
    for (let seconds = 0; seconds < 30; seconds += 5) {
      await pass(5000);
      thread(0).say({ type: "pong" });
    }
    expect(thread(1).stopped).toBe(false);
    await pass(5000);
    expect(thread(0).stopped).toBe(false);
    expect(thread(1).stopped).toBe(true);
    expect(events()).toContain("read_worker_silent");
  });

  it("are stopped when they send what the protocol doesn't have", () => {
    const { thread, start } = poolOf(1);
    start();
    thread(0).say({ type: "answered", id: 1, ok: true, body: "not bytes", usage: [] });
    expect(thread(0).stopped).toBe(true);
    expect(events()).toContain("read_worker_bad_message");
  });
});

it("writes a thread's log line under the request it worked for", () => {
  const { thread, start } = poolOf(1);
  start();
  lines = [];
  const line = { type: "log", event: "draft_unreadable", error: "SyntaxError" };
  thread(0).say({ ...line, requestId: "abc" });
  expect(lines.join("")).toMatch(
    /"level":"warn","event":"draft_unreadable","request_id":"abc","error":"SyntaxError"/,
  );
});

describe("closing", () => {
  it("asks each thread to end, and starts no more", async () => {
    const { pool, pass, threads, thread, start } = poolOf(2);
    start();
    const closed = pool.close();
    expect(thread(0).types()).toEqual(["close"]);
    thread(0).end();
    thread(1).end();
    await closed;
    await pass(60_000);
    expect(threads).toHaveLength(2);
    expect(pool.ready()).toBe(false);
  });

  it("stops one that hasn't ended after 5 seconds", async () => {
    const { pool, pass, thread, start } = poolOf(1);
    start();
    const closed = pool.close();
    await pass(4999);
    expect(thread(0).stopped).toBe(false);
    await pass(1);
    expect(thread(0).stopped).toBe(true);
    await closed;
  });

  it("ends at once when no thread was started", async () => {
    const { pool, threads } = poolOf(2);
    await pool.close();
    expect(threads).toEqual([]);
  });
});
