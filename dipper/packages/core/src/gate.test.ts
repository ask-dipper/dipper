import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { createGate, hearingWaits, type Gate, type GateLimits } from "./gate.ts";

const BUSY = "Dipper is busy with other work. Try again in a moment.";

function gateOf(limits: Partial<GateLimits> = {}): Gate {
  return createGate({
    name: "test",
    slots: 2,
    perOwner: 1,
    waitingPerOwner: 8,
    waiting: 64,
    waitMs: 60_000,
    ...limits,
  });
}

/** Work that runs until told to end, which notes when it starts. */
function jobsOn(gate: Gate) {
  const started: string[] = [];
  const ends = new Map<string, () => void>();
  return {
    started,
    add: async (owner: string, job: string, signal?: AbortSignal) =>
      gate.run(owner, signal, async () => {
        started.push(job);
        const held = Promise.withResolvers<string>();
        ends.set(job, () => {
          held.resolve(job);
        });
        return held.promise;
      }),
    /** Ends a running job and lets the next one start. */
    end: async (job: string) => {
      ends.get(job)?.();
      await settled();
    },
  };
}

/** Every promise that can settle without a timer has. */
const settled = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

describe("createGate", () => {
  it("runs as many at once as it has slots, and returns what each gives", async () => {
    const gate = gateOf();
    const jobs = jobsOn(gate);
    const all = [jobs.add("a", "a1"), jobs.add("b", "b1"), jobs.add("c", "c1")];
    await settled();
    expect(jobs.started).toEqual(["a1", "b1"]);
    expect(gate.stats()).toEqual({ running: 2, waiting: 1 });
    await jobs.end("a1");
    expect(jobs.started).toEqual(["a1", "b1", "c1"]);
    await jobs.end("b1");
    await jobs.end("c1");
    expect(await Promise.all(all)).toEqual(["a1", "b1", "c1"]);
    expect(gate.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("takes waiting people in turn, each one's work oldest first", async () => {
    const gate = gateOf({ slots: 1 });
    const jobs = jobsOn(gate);
    const order = ["a1", "a2", "a3", "b1", "b2", "c1"];
    const all = order.map(async (job) => jobs.add(job.slice(0, 1), job));
    for (const job of ["a1", "b1", "c1", "a2", "b2", "a3"]) {
      await settled();
      expect(jobs.started.at(-1)).toBe(job);
      await jobs.end(job);
    }
    await Promise.all(all);
  });

  it("holds one person to their own limit while slots are free, however their email is written", async () => {
    const jobs = jobsOn(gateOf({ slots: 3 }));
    const all = [
      jobs.add("Sam@acme.com", "s1"),
      jobs.add("sam@acme.com", "s2"),
      jobs.add("li@acme.com", "l1"),
    ];
    await settled();
    expect(jobs.started).toEqual(["s1", "l1"]);
    await jobs.end("s1");
    expect(jobs.started).toEqual(["s1", "l1", "s2"]);
    await jobs.end("l1");
    await jobs.end("s2");
    await Promise.all(all);
  });

  it("gives the next free slot to a newcomer when one person holds them all", async () => {
    const jobs = jobsOn(gateOf({ perOwner: 2 }));
    const all = [
      ...["a1", "a2", "a3", "a4"].map(async (job) => jobs.add("a", job)),
      jobs.add("b", "b1"),
      jobs.add("b", "b2"),
    ];
    await settled();
    expect(jobs.started).toEqual(["a1", "a2"]);
    for (const [ended, next] of [
      ["a1", "b1"],
      ["a2", "a3"],
      ["b1", "b2"],
      ["a3", "a4"],
    ] as const) {
      await jobs.end(ended);
      expect(jobs.started.at(-1)).toBe(next);
    }
    await jobs.end("b2");
    await jobs.end("a4");
    await Promise.all(all);
  });

  it("refuses work past what one person, or everyone, may have waiting", async () => {
    const gate = gateOf({ slots: 1, waitingPerOwner: 1, waiting: 2 });
    const jobs = jobsOn(gate);
    const all = [jobs.add("a", "a1"), jobs.add("a", "a2")];
    expect(await rejectionOf(jobs.add("a", "a3"))).toMatchObject({
      code: "upstream",
      message: BUSY,
    });
    all.push(jobs.add("b", "b1"));
    expect((await rejectionOf(jobs.add("c", "c1"))).message).toBe(BUSY);
    expect(gate.stats()).toEqual({ running: 1, waiting: 2 });
    for (const job of ["a1", "b1", "a2"]) {
      await jobs.end(job);
    }
    await Promise.all(all);
  });

  it("refuses work that waited too long, and leaves no timer for work that started", async () => {
    const timers = new Set<() => void>();
    const gate = gateOf({
      slots: 1,
      waitMs: 5000,
      after: (ms, run) => {
        expect(ms).toBe(5000);
        timers.add(run);
        return () => {
          timers.delete(run);
        };
      },
    });
    const jobs = jobsOn(gate);
    const first = jobs.add("a", "a1");
    const late = jobs.add("b", "b1");
    const next = jobs.add("c", "c1");
    expect(timers.size).toBe(2);
    const [expire] = timers;
    expire?.();
    const error = await rejectionOf(late);
    expect(error).toMatchObject({ code: "upstream", message: BUSY });
    expect(error.cause).toMatchObject({ message: "test: waited 5000 ms" });
    await jobs.end("a1");
    expect(jobs.started).toEqual(["a1", "c1"]);
    expect(timers.size).toBe(0);
    await jobs.end("c1");
    await Promise.all([first, next]);
  });

  it("lets a caller that stops waiting leave at once, and gives its place to the next", async () => {
    const gate = gateOf({ slots: 1 });
    const jobs = jobsOn(gate);
    const stop = new AbortController();
    const first = jobs.add("a", "a1");
    const stopped = jobs.add("b", "b1", stop.signal);
    const next = jobs.add("c", "c1");
    stop.abort();
    expect(gate.stats()).toEqual({ running: 1, waiting: 1 });
    expect((await rejectionOf(stopped)).message).toMatch("The caller stopped waiting");
    await jobs.end("a1");
    expect(jobs.started).toEqual(["a1", "c1"]);
    await jobs.end("c1");
    await Promise.all([first, next]);
    expect((await rejectionOf(jobs.add("b", "b2", stop.signal))).message).toMatch(
      "The caller stopped waiting",
    );
    expect(jobs.started).toEqual(["a1", "c1"]);
    expect(gate.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("starts nothing for a caller that stops just as its slot frees up", async () => {
    const gate = gateOf({ slots: 1 });
    const stop = new AbortController();
    const first = Promise.withResolvers<undefined>();
    const running = gate.run("a", undefined, async () => first.promise);
    let ran = false;
    const waiting = rejectionOf(
      gate.run("b", stop.signal, async () => {
        ran = true;
        return Promise.resolve();
      }),
    );
    first.resolve(undefined);
    while (gate.stats().waiting > 0) {
      await Promise.resolve();
    }
    stop.abort();
    expect((await waiting).message).toMatch("The caller stopped waiting");
    await running;
    expect(ran).toBe(false);
    expect(gate.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("frees the slot once when running work throws or its caller stops", async () => {
    const gate = gateOf({ slots: 1 });
    const stop = new AbortController();
    const failing = [
      gate.run("a", undefined, () => {
        throw new Error("at once");
      }),
      gate.run("b", undefined, async () => Promise.reject(new Error("later"))),
      gate.run("c", stop.signal, async () => {
        stop.abort();
        await settled();
        throw new Error("stopped");
      }),
    ];
    const errors = await Promise.all(failing.map(rejectionOf));
    expect(errors.map(({ message }) => message)).toEqual(["at once", "later", "stopped"]);
    expect(gate.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("keeps its limits and ends empty after 1,000 jobs that end, fail or stop at random", async () => {
    const gate = gateOf({ slots: 3, perOwner: 2, waitingPerOwner: 1000, waiting: 1000 });
    const byOwner = new Map<string, number>();
    let most = 0;
    // A small fixed generator, so a failure repeats.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    const job = async () => {
      const owner = `person${String(random(5))}`;
      const stop = new AbortController();
      const [turns, stopAfter, fails] = [random(4), random(40), random(4) === 0];
      const work = gate.run(owner, stop.signal, async () => {
        const mine = (byOwner.get(owner) ?? 0) + 1;
        byOwner.set(owner, mine);
        most = Math.max(most, gate.stats().running);
        expect(mine).toBeLessThanOrEqual(2);
        for (let turn = 0; turn < turns; turn += 1) {
          await settled();
        }
        byOwner.set(owner, (byOwner.get(owner) ?? 0) - 1);
        if (fails) {
          throw new Error("failed");
        }
      });
      const stopping = async () => {
        for (let turn = 0; turn < stopAfter; turn += 1) {
          await settled();
        }
        stop.abort();
      };
      return Promise.all([work, stopAfter < 10 ? stopping() : undefined]);
    };
    const ended = await Promise.allSettled(Array.from({ length: 1000 }, job));
    expect(new Set(ended.map(({ status }) => status)).size).toBe(2);
    expect(most).toBe(3);
    expect(gate.stats()).toEqual({ running: 0, waiting: 0 });
  });

  it("tells whoever listens when work inside starts and stops waiting, and only then", async () => {
    const jobs = jobsOn(gateOf({ slots: 1 }));
    const ended = vi.fn();
    const onWait = vi.fn(() => ended);
    const first = hearingWaits(onWait, async () => jobs.add("a", "a1"));
    const unheard = jobs.add("b", "b1");
    await settled();
    expect(onWait).not.toHaveBeenCalled();
    const stop = new AbortController();
    const second = hearingWaits(onWait, async () => jobs.add("c", "c1"));
    const left = hearingWaits(onWait, async () => jobs.add("d", "d1", stop.signal));
    await settled();
    expect(onWait).toHaveBeenCalledTimes(2);
    stop.abort();
    await rejectionOf(left);
    expect(ended).toHaveBeenCalledTimes(1);
    await jobs.end("a1");
    await jobs.end("b1");
    expect(ended).toHaveBeenCalledTimes(2);
    await jobs.end("c1");
    await Promise.all([first, unheard, second]);
  });
});
