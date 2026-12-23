// Which requests share a read of Cube's member list, and which must not. The list decides what a
// person may query, so sharing one with somebody it wasn't read for would show them hidden data.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { fixtureRepo } from "../commands/client-repo.ts";
import { contextFor } from "../context.ts";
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
  return {
    started,
    ask: async (cube: Parameters<typeof share>[0], what: string[], signal?: AbortSignal) =>
      share(cube, what, signal, async () => {
        const read = Promise.withResolvers<string>();
        started.push(read);
        return read.promise;
      }),
  };
}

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
    const start = performance.now();
    let later = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => start + later);
    const all = [ask(LIVE, ["a"])];
    later = 4900;
    all.push(ask(LIVE, ["a"]));
    expect(started).toHaveLength(1);
    later = 5000;
    all.push(ask(LIVE, ["a"]));
    expect(started).toHaveLength(2);
    // The old one ends, and the new one can still be joined.
    started[0]?.resolve("old");
    expect(await Promise.all(all.slice(0, 2))).toEqual(["old", "old"]);
    all.push(ask(LIVE, ["a"]));
    clock.mockRestore();
    expect(started).toHaveLength(2);
    started[1]?.resolve("new");
    expect(await Promise.all(all.slice(2))).toEqual(["new", "new"]);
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
    const maya = async () => contextFor(config, "maya@acme.com", { name: "cli" });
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
