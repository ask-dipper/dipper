// Which requests share a read of Cube's member list, and which must not. The list decides what a
// person may query, so sharing one with somebody it wasn't read for would show them hidden data.
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { fixtureRepo } from "../commands/client-repo.ts";
import { contextFor } from "../context.ts";
import { Busy, createGate, hearingWaits } from "../gate.ts";
import { withWriteLock } from "../repo/lock.ts";
import { loadMembers, loadMeta, type Meta } from "./client.ts";
import { startFakeCube, type FakeCube } from "./fake.ts";
import { visibleMeta } from "./request.ts";
import { newSharedReads, sharedReads } from "./shared-reads.ts";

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

/** Moves the clock that reads are timed by, until the test ends. */
function laterClock(): (ms: number) => void {
  // Whole, so that adding to it is exact: a fraction can round 5000 ms later to just under 5000.
  const start = Math.round(performance.now());
  let later = 0;
  vi.spyOn(performance, "now").mockImplementation(() => start + later);
  return (ms) => {
    later = ms;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sharedReads", () => {
  it("shares a read while it runs, and starts another once it has ended", async () => {
    const { started, ask } = reads();
    const both = [ask(LIVE, ["a"]), ask(LIVE, ["a"])];
    expect(started).toHaveLength(1);
    started[0]?.resolve("first");
    expect(await Promise.all(both)).toEqual(["first", "first"]);
    const later = ask(LIVE, ["a"]);
    expect(started).toHaveLength(2);
    started[1]?.resolve("second");
    expect(await later).toBe("second");
  });

  it("keeps apart reads that differ in anything the answer depends on", async () => {
    const { started, ask } = reads();
    const all = [
      ask(LIVE, ["a", "b"]),
      ask(LIVE, ["a"]),
      ask(LIVE, ["b", "a"]),
      ask(LIVE, ["a,b"]),
      ask({ ...LIVE, secret: "two" }, ["a", "b"]),
      ask({ ...LIVE, apiUrl: "http://other" }, ["a", "b"]),
      ask({ ...LIVE, draft: "one" }, ["a", "b"]),
      ask({ ...LIVE, draft: "two" }, ["a", "b"]),
    ];
    expect(started).toHaveLength(all.length);
    for (const [at, read] of started.entries()) {
      read.resolve(String(at));
    }
    expect(await Promise.all(all)).toEqual(all.map((_, at) => String(at)));
  });

  it("gives everyone a failed read's error, and keeps none of it", async () => {
    const { started, ask } = reads();
    const all = [1, 2, 3].map(async () => rejectionOf(ask(LIVE, ["a"])));
    started[0]?.reject(new Error("Cube is down."));
    expect((await Promise.all(all)).map(({ message }) => message)).toEqual([
      "Cube is down.",
      "Cube is down.",
      "Cube is down.",
    ]);
    const later = ask(LIVE, ["a"]);
    started[1]?.resolve("back");
    expect(await later).toBe("back");
  });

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

  it("isn't joined once it has run for long, so one that hangs doesn't hold up everyone", async () => {
    const { started, ask } = reads();
    const at = laterClock();
    const all = [ask(LIVE, ["a"])];
    at(4900);
    all.push(ask(LIVE, ["a"]));
    expect(started).toHaveLength(1);
    at(5000);
    all.push(ask(LIVE, ["a"]));
    expect(started).toHaveLength(2);
    // The old one ends, and the new one can still be joined.
    started[0]?.resolve("old");
    expect(await Promise.all(all.slice(0, 2))).toEqual(["old", "old"]);
    all.push(ask(LIVE, ["a"]));
    expect(started).toHaveLength(2);
    started[1]?.resolve("new");
    expect(await Promise.all(all.slice(2))).toEqual(["new", "new"]);
  });

  it("is joined however long it waits for its turn, and for a while after it gets it", async () => {
    const { started, waiting, free, ask } = readsInLine();
    const at = laterClock();
    const all = [ask()];
    for (const ms of [6000, 60_000, 170_000]) {
      at(ms);
      all.push(ask());
    }
    // The line never holds more than one of the same.
    expect(waiting()).toBe(1);
    await free();
    at(174_000);
    all.push(ask());
    expect(started).toHaveLength(1);
    at(175_000);
    const later = ask();
    expect(waiting()).toBe(1);
    started[0]?.resolve("first");
    expect(await Promise.all(all)).toEqual(Array.from({ length: 5 }, () => "first"));
    await settled();
    started[1]?.resolve("second");
    expect(await later).toBe("second");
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

  it("stops telling someone who leaves that it waits, though it goes on for the others", async () => {
    const { started, free, ask } = readsInLine();
    const ended = [vi.fn(), vi.fn()];
    const stop = new AbortController();
    const signals = [undefined, stop.signal];
    const [stayed, left] = ended.map(async (end, at) =>
      hearingWaits(
        () => end,
        async () => ask(signals[at]),
      ),
    );
    const calls = () => ended.map((end) => end.mock.calls.length);
    const gone = rejectionOf(left ?? Promise.resolve());
    expect(calls()).toEqual([0, 0]);
    stop.abort();
    await gone;
    expect(calls()).toEqual([0, 1]);
    await free();
    expect(calls()).toEqual([1, 1]);
    started[0]?.resolve("first");
    expect(await stayed).toBe("first");
    expect(calls()).toEqual([1, 1]);
  });

  it("asks once more for those who joined a read that was refused its turn", async () => {
    const { started, ask } = reads();
    const first = rejectionOf(ask(LIVE, ["a"]));
    const joined = [ask(LIVE, ["a"]), ask(LIVE, ["a"])];
    started[0]?.reject(new Busy("upstream", "Dipper is busy."));
    expect(await first).toBeInstanceOf(Busy);
    await settled();
    // Between them they ask once, so the line grows by no more than one.
    expect(started).toHaveLength(2);
    started[1]?.resolve("second");
    expect(await Promise.all(joined)).toEqual(["second", "second"]);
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

  it("stops once everyone who asked has left, and is never joined after that", async () => {
    const { started, signals, ask } = reads();
    const stops = [new AbortController(), new AbortController()];
    const left = stops.map(async ({ signal }) => rejectionOf(ask(LIVE, ["a"], signal)));
    stops[0]?.abort();
    await left[0];
    expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
    stops[1]?.abort();
    // Asked before the read was stopped, so it goes on for this one.
    const joined = ask(LIVE, ["a"]);
    await left[1];
    expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
    started[0]?.resolve("first");
    expect(await joined).toBe("first");

    const last = new AbortController();
    const gone = rejectionOf(ask(LIVE, ["a"], last.signal));
    last.abort();
    await gone;
    expect(signals[1]?.aborted).toBe(true);
    const fresh = [ask(LIVE, ["a"]), ask(LIVE, ["a"])];
    expect(started).toHaveLength(3);
    // The stopped read ends late, and leaves the new one alone.
    started[1]?.reject(new Error("Stopped."));
    await settled();
    fresh.push(ask(LIVE, ["a"]));
    expect(started).toHaveLength(3);
    expect(signals[2]?.aborted).toBe(false);
    started[2]?.resolve("fresh");
    expect(await Promise.all(fresh)).toEqual(["fresh", "fresh", "fresh"]);
  });

  it("leaves the line once everyone who asked has left", async () => {
    const { started, waiting, free, ask } = readsInLine();
    const stop = new AbortController();
    const gone = rejectionOf(ask(stop.signal));
    expect(waiting()).toBe(1);
    stop.abort();
    await gone;
    await settled();
    expect(waiting()).toBe(0);
    const next = ask();
    await free();
    expect(started).toHaveLength(1);
    started[0]?.resolve("next");
    expect(await next).toBe("next");
  });

  it("starts anew for whoever asks after newSharedReads", async () => {
    const { started, ask } = reads();
    const before = ask(LIVE, ["a"]);
    newSharedReads();
    const after = [ask(LIVE, ["a"]), ask(LIVE, ["a"])];
    expect(started).toHaveLength(2);
    started[1]?.resolve("new");
    expect(await Promise.all(after)).toEqual(["new", "new"]);
    started[0]?.resolve("old");
    expect(await before).toBe("old");
  });
});

describe("Cube's member list", () => {
  let fake: FakeCube;
  let answer: PromiseWithResolvers<undefined>;

  beforeEach(async () => {
    answer = Promise.withResolvers();
    fake = await startFakeCube({
      beforeMeta: async () => {
        await answer.promise;
      },
    });
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure", meta: { icon: "x" } }]);
    fake.members.set("finance", [{ name: "orders.cogs", kind: "measure" }]);
    fake.members.set("pii", [{ name: "customers.email", kind: "dimension" }]);
  });

  afterEach(() => {
    fake.close();
  });

  /** Lets Cube answer once it has had time to be asked by everyone. */
  async function answered<T>(asked: Promise<T>[]): Promise<T[]> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    answer.resolve(undefined);
    return Promise.all(asked);
  }

  it("is read once for everyone in the same groups who asks at the same time", async () => {
    const all = await answered(
      Array.from({ length: 20 }, async () => loadMembers(fake.cube, ["everyone", "finance"])),
    );
    expect(fake.metaReads).toEqual([["everyone", "finance"]]);
    for (const members of all) {
      expect([...members.keys()]).toEqual(["orders.count", "orders.cogs"]);
    }
    await loadMembers(fake.cube, ["everyone", "finance"]);
    expect(fake.metaReads).toHaveLength(2);
  });

  it("is read apart for people whose lists differ by one scope", async () => {
    const [plain, scoped] = await answered([
      loadMembers(fake.cube, ["everyone"]),
      loadMembers(fake.cube, ["everyone", "pii"]),
    ]);
    expect(fake.metaReads).toHaveLength(2);
    expect([...(plain?.keys() ?? [])]).toEqual(["orders.count"]);
    expect([...(scoped?.keys() ?? [])]).toEqual(["orders.count", "customers.email"]);
  });

  it("is read apart for a draft", async () => {
    fake.draftMembers.set("everyone", [{ name: "orders.drafted", kind: "measure" }]);
    const [live, drafted] = await answered([
      loadMembers(fake.cube, ["everyone"]),
      loadMembers({ ...fake.cube, draft: "a-draft-id" }, ["everyone"]),
    ]);
    expect([...(live?.keys() ?? [])]).toEqual(["orders.count"]);
    expect([...(drafted?.keys() ?? [])]).toEqual(["orders.drafted"]);
  });

  it("can't be changed by one of the requests that hold it", async () => {
    const [meta] = await answered<Meta>([loadMeta(fake.cube, ["everyone"])]);
    expect(Object.isFrozen(meta?.cubes)).toBe(true);
    expect(Object.isFrozen(meta?.cubes[0]?.measures[0]?.meta)).toBe(true);
  });

  it("isn't asked for any more once everyone who asked has left", async () => {
    const asked = Promise.withResolvers<undefined>();
    const dropped = Promise.withResolvers<undefined>();
    // A Cube that hangs. Its open request would keep a command that has answered from ending.
    const hung = createServer((request) => {
      asked.resolve(undefined);
      request.socket.on("close", () => {
        dropped.resolve(undefined);
      });
    });
    await new Promise<void>((resolve) => hung.listen(0, "127.0.0.1", resolve));
    const address = hung.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const stop = new AbortController();
    const cube = { apiUrl: `http://127.0.0.1:${String(port)}`, secret: "test" };
    const gone = rejectionOf(loadMeta(cube, ["everyone"], stop.signal));
    await asked.promise;
    stop.abort();
    expect((await gone).message).toContain("The caller stopped waiting");
    await dropped.promise;
    hung.close();
  });

  it("is read again by a request that starts after a change to the repo ends", async () => {
    const repoDir = await fixtureRepo();
    const older = loadMembers(fake.cube, ["everyone"]);
    await withWriteLock(repoDir, async () => Promise.resolve());
    await answered([older, loadMembers(fake.cube, ["everyone"])]);
    expect(fake.metaReads).toHaveLength(2);
    // A change that fails may have written some of its files.
    answer = Promise.withResolvers();
    const next = loadMembers(fake.cube, ["everyone"]);
    await rejectionOf(withWriteLock(repoDir, async () => Promise.reject(new Error("Stopped."))));
    await answered([next, loadMembers(fake.cube, ["everyone"])]);
    expect(fake.metaReads).toHaveLength(4);
  });

  it("follows access.yaml on a person's next request, whatever is still being read", async () => {
    const repoDir = await fixtureRepo();
    const config = { repoDir, cube: fake.cube };
    const maya = async () =>
      contextFor(config, "maya@acme.com", { name: "cli", via: "process", scope: "write" });
    const older = visibleMeta(await maya());
    const file = join(repoDir, "access.yaml");
    const access = await readFile(file, "utf8");
    await writeFile(
      file,
      access.replace("groups: [finance], scopes: [pii]", "groups: [marketing]"),
    );
    const names = (await answered([older, visibleMeta(await maya())])).map(({ cubes }) =>
      cubes.flatMap(({ measures, dimensions }) =>
        [...measures, ...dimensions].map(({ name }) => name),
      ),
    );
    expect(names).toEqual([["orders.count", "orders.cogs", "customers.email"], ["orders.count"]]);
  });
});
