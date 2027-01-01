// Which requests share a read of Cube's member list, and which must not. The list decides what a
// person may query, so sharing one with somebody it wasn't read for would show them hidden data.
import { afterEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { Busy, createGate, hearingWaits } from "../gate.ts";
import { sharedReads } from "./shared-reads.ts";

const LIVE = { apiUrl: "http://cube", secret: "one" };

/** Reads that go on until told to end, counted as they start. */
function reads() {
  const share = sharedReads<string>();
  const started: PromiseWithResolvers<string>[] = [];
  const signals: AbortSignal[] = [];
  return {
    started,
    /** What tells each read that nobody waits for it any more. */
    signals,
    ask: async (cube: Parameters<typeof share>[0], what: string[], signal?: AbortSignal) =>
      share(cube, what, signal, async (left) => {
        const read = Promise.withResolvers<string>();
        started.push(read);
        signals.push(left);
        return read.promise;
      }),
  };
}

/** The same reads, but they wait for a turn, which another read has until `free` is called. */
function readsInLine() {
  const gate = createGate({
    name: "test",
    slots: 1,
    perOwner: 1,
    waitingPerOwner: 8,
    waiting: 8,
    waitMs: 60_000,
  });
  const held = Promise.withResolvers<undefined>();
  void gate.run("coverage", undefined, async () => held.promise);
  const share = sharedReads<string>();
  const started: PromiseWithResolvers<string>[] = [];
  return {
    started,
    waiting: () => gate.stats().waiting,
    free: async () => {
      held.resolve(undefined);
      await settled();
    },
    ask: async (signal?: AbortSignal) =>
      share(LIVE, ["a"], signal, async (left) =>
        gate.run("coverage", left, async () => {
          const read = Promise.withResolvers<string>();
          started.push(read);
          return read.promise;
        }),
      ),
  };
}

/** Every promise that can settle without a timer has. */
const settled = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sharedReads", () => {
  it("lets one caller stop waiting without stopping the others", async () => {
    const { started, ask } = reads();
    const stop = new AbortController();
    // The one that started the read is the one that leaves.
    const left = rejectionOf(ask(LIVE, ["a"], stop.signal));
    const stayed = ask(LIVE, ["a"]);
    stop.abort();
    expect((await left).message).toContain("The caller stopped waiting");
    started[0]?.resolve("still here");
    expect(await stayed).toBe("still here");
    expect(await rejectionOf(ask(LIVE, ["a"], stop.signal))).toMatchObject({ code: "upstream" });
    expect(started).toHaveLength(1);
  });

  it("tells everyone who asked while it waits for its turn, whenever they came", async () => {
    const { started, free, ask } = readsInLine();
    const ended = [vi.fn(), vi.fn(), vi.fn()];
    const heard = ended.map((end) => vi.fn(() => end));
    const calls = (each: (typeof ended | typeof heard)[number][]) =>
      each.map((spy) => spy.mock.calls.length);
    const all = heard.slice(0, 2).map(async (onWait) => hearingWaits(onWait, async () => ask()));
    all.push(ask());
    expect(calls(heard)).toEqual([1, 1, 0]);
    expect(calls(ended)).toEqual([0, 0, 0]);
    await free();
    expect(calls(ended)).toEqual([1, 1, 0]);
    all.push(...heard.slice(2).map(async (onWait) => hearingWaits(onWait, async () => ask())));
    started[0]?.resolve("first");
    await Promise.all(all);
    expect(calls(heard)).toEqual([1, 1, 0]);
  });

  it("refuses those who joined once their second read is refused too", async () => {
    const { started, ask } = reads();
    const all = [1, 2, 3].map(async () => rejectionOf(ask(LIVE, ["a"])));
    started[0]?.reject(new Busy("upstream", "Dipper is busy."));
    await settled();
    expect(started).toHaveLength(2);
    started[1]?.reject(new Busy("upstream", "Dipper is busy."));
    for (const error of await Promise.all(all)) {
      expect(error).toBeInstanceOf(Busy);
    }
    expect(started).toHaveLength(2);
  });
});
