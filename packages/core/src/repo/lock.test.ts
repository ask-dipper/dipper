// The client repo's write lock, over temporary folders: an in-process queue per repo, and a lock
// file another process would see. A fake clock stands in for waiting, so no test races real time.
import { renameSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { CommandError } from "../errors.ts";
import { git } from "./git.ts";
import {
  LIVE_STALE_MS,
  lockFileFor,
  STALE_MS,
  WAIT_MS,
  withWriteLock,
  type LockOptions,
} from "./lock.ts";

import * as files from "node:fs/promises";

async function gitRepo(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-lock-"));
  await git(repoDir, ["init", "--quiet"]);
  return repoDir;
}

/** A clock that only moves when the lock waits, and a hook for what happens while it waits. */
function fakeClock(
  whileWaiting: (sleeps: number) => Promise<void> = async () => Promise.resolve(),
) {
  const clock = { at: 1_000_000, sleeps: 0 };
  const options: LockOptions = {
    now: () => clock.at,
    sleep: async (ms) => {
      clock.at += ms;
      clock.sleeps += 1;
      await whileWaiting(clock.sleeps);
    },
    alive: () => true,
  };
  return { clock, options };
}

/** The lock file another process on this machine would leave, taken at the instant. */
function heldBy(pid: number, at: number, host = hostname()): string {
  return JSON.stringify({ pid, host, at, token: "theirs" });
}

/** A promise the test settles by hand. */
function gate() {
  return Promise.withResolvers<undefined>();
}

const BUSY = new CommandError(
  "upstream",
  "Another change to this client's repo is still being saved. Try again in a moment.",
);

describe("the client repo's write lock", () => {
  it("keeps its file in the git folder of a repo, and in the temp folder for any other folder", async () => {
    const repoDir = await gitRepo();
    expect(await lockFileFor(repoDir)).toEqual({
      path: join(await realpath(repoDir), ".git", "dipper-write.lock"),
      gitRoot: true,
    });
    const plain = await mkdtemp(join(tmpdir(), "dipper-lock-"));
    const outside = await lockFileFor(plain);
    expect(outside.gitRoot).toBe(false);
    expect(outside.path.startsWith(join(tmpdir(), "dipper-write-"))).toBe(true);
    expect(await lockFileFor(plain)).toEqual(outside);
    expect(await lockFileFor(repoDir)).not.toEqual(outside);
  });

  it("holds the file while the work runs, uncommitted, and removes it after", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const during = await withWriteLock(repoDir, async ({ gitRoot }) => {
      const held: unknown = JSON.parse(await readFile(path, "utf8"));
      return { gitRoot, held, status: await git(repoDir, ["status", "--porcelain", "--ignored"]) };
    });
    expect(during).toMatchObject({
      gitRoot: true,
      held: { pid: process.pid, host: hostname() },
      status: "",
    });
    expect(await readdir(join(repoDir, ".git"))).not.toContainEqual(
      expect.stringContaining("dipper-write"),
    );
  });

  it("lets go when the work fails", async () => {
    const repoDir = await gitRepo();
    const failing = withWriteLock(repoDir, async () => Promise.reject(new Error("broke")));
    expect((await rejectionOf(failing)).message).toMatch("broke");
    expect(await withWriteLock(repoDir, async () => Promise.resolve("next"))).toBe("next");
  });

  it("runs one change at a time per repo in this process, in the order they came", async () => {
    const repoDir = await gitRepo();
    const linked = join(await mkdtemp(join(tmpdir(), "dipper-lock-")), "same");
    await symlink(repoDir, linked);
    const first = gate();
    const started = gate();
    const order: string[] = [];
    const a = withWriteLock(repoDir, async () => {
      order.push("a starts");
      started.resolve(undefined);
      await first.promise;
      order.push("a ends");
    });
    const b = withWriteLock(linked, async () => Promise.resolve(order.push("b")));
    const c = withWriteLock(repoDir, async () => Promise.resolve(order.push("c")));
    await started.promise;
    expect(order).toEqual(["a starts"]);
    first.resolve(undefined);
    await Promise.all([a, b, c]);
    expect(order).toEqual(["a starts", "a ends", "b", "c"]);
  });

  it("runs changes to different repos at the same time", async () => {
    const [one, two] = await Promise.all([gitRepo(), gitRepo()]);
    const first = gate();
    const a = withWriteLock(one, async () => first.promise);
    expect(await withWriteLock(two, async () => Promise.resolve("done"))).toBe("done");
    first.resolve(undefined);
    await a;
  });

  it("waits for another process's lock, then takes it when that process lets go", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock(async (sleeps) => {
      if (sleeps === 3) {
        await rm(path);
      }
    });
    await writeFile(path, heldBy(4242, clock.at));
    expect(await withWriteLock(repoDir, async () => Promise.resolve("mine"), options)).toBe("mine");
    expect(clock.sleeps).toBe(3);
    expect(await readdir(join(repoDir, ".git"))).not.toContainEqual(
      expect.stringContaining("dipper-write"),
    );
  });

  it("gives up after a few seconds, and leaves the other process's lock alone", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    const theirs = heldBy(4242, clock.at);
    await writeFile(path, theirs);
    let ran = false;
    const waiting = withWriteLock(
      repoDir,
      async () => {
        ran = true;
        return Promise.resolve();
      },
      options,
    );
    expect(await rejectionOf(waiting)).toEqual(BUSY);
    expect(ran).toBe(false);
    expect(clock.at - 1_000_000).toBeGreaterThanOrEqual(WAIT_MS);
    expect(clock.at - 1_000_000).toBeLessThan(WAIT_MS + 1_000);
    expect(await readFile(path, "utf8")).toBe(theirs);
    expect(
      await rejectionOf(
        withWriteLock(repoDir, async () => Promise.resolve("later"), fakeClock().options),
      ),
    ).toEqual(BUSY);
  });

  it("takes over a lock whose process is gone, without waiting", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(path, heldBy(4242, clock.at));
    const dead = { ...options, alive: (pid: number) => pid !== 4242 };
    expect(await withWriteLock(repoDir, async () => Promise.resolve("mine"), dead)).toBe("mine");
    expect(clock.sleeps).toBe(0);
    expect(await readdir(join(repoDir, ".git"))).not.toContainEqual(
      expect.stringContaining("dipper-write"),
    );
  });

  it.each([undefined, performance.timeOrigin - 1])(
    "takes over a lock from an earlier process with this PID and start %s",
    async (processStart) => {
      const repoDir = await gitRepo();
      const { path } = await lockFileFor(repoDir);
      const { clock, options } = fakeClock();
      await writeFile(
        path,
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          at: clock.at,
          processStart,
          token: "old",
        }),
      );
      expect(await withWriteLock(repoDir, async () => Promise.resolve("mine"), options)).toBe(
        "mine",
      );
      expect(clock.sleeps).toBe(0);
    },
  );

  it("keeps a lock with the current process start, as a different worker may hold it", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(
      path,
      JSON.stringify({
        pid: process.pid,
        host: hostname(),
        at: clock.at,
        processStart: performance.timeOrigin,
        token: "worker",
      }),
    );
    expect(
      await rejectionOf(withWriteLock(repoDir, async () => Promise.resolve("mine"), options)),
    ).toEqual(BUSY);
  });

  it("keeps a live lock on this machine past five minutes, as a slow change still holds it", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    const theirs = heldBy(4242, clock.at - STALE_MS - 1);
    await writeFile(path, theirs);
    expect(
      await rejectionOf(withWriteLock(repoDir, async () => Promise.resolve("mine"), options)),
    ).toEqual(BUSY);
    expect(await readFile(path, "utf8")).toBe(theirs);
  });

  it("takes over a live lock on this machine after an hour, whose process number may be reused", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(path, heldBy(4242, clock.at - LIVE_STALE_MS - 1));
    expect(await withWriteLock(repoDir, async () => Promise.resolve("mine"), options)).toBe("mine");
  });

  it("never removes a lock that took the place of the one it judged stale", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(path, heldBy(4242, clock.at));
    // While this process judges the dead holder's lock stale, another takes it over first.
    const taker = heldBy(4343, clock.at);
    const alive = (pid: number) => {
      if (pid === 4242) {
        writeFileSync(path, taker);
      }
      return pid !== 4242;
    };
    // And a third locks the moment the lock's place is empty, should anything ever empty it.
    vi.spyOn(files, "rename").mockImplementationOnce(async (from, to) => {
      renameSync(from, to);
      writeFileSync(path, heldBy(4444, clock.at));
      return Promise.resolve();
    });
    expect(
      await rejectionOf(
        withWriteLock(repoDir, async () => Promise.resolve("mine"), { ...options, alive }),
      ),
    ).toEqual(BUSY);
    expect(await readFile(path, "utf8")).toBe(taker);
    expect(await readdir(join(repoDir, ".git"))).toEqual<unknown>(
      expect.not.arrayContaining([expect.stringMatching(/dipper-write\.lock\./)]),
    );
  });

  it("clears the mark of a process that stopped while taking over a stale lock", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(path, heldBy(4242, clock.at));
    await writeFile(`${path}.breaking`, heldBy(4545, clock.at));
    const dead = { ...options, alive: (pid: number) => pid !== 4242 && pid !== 4545 };
    expect(await withWriteLock(repoDir, async () => Promise.resolve("mine"), dead)).toBe("mine");
    expect(await readdir(join(repoDir, ".git"))).not.toContainEqual(
      expect.stringContaining("dipper-write"),
    );
  });

  it("takes over a lock from another machine older than any change takes", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(path, heldBy(4242, clock.at - STALE_MS - 1, "elsewhere"));
    expect(await withWriteLock(repoDir, async () => Promise.resolve("mine"), options)).toBe("mine");
    await writeFile(path, "not a lock Dipper wrote");
    expect(
      await rejectionOf(withWriteLock(repoDir, async () => Promise.resolve("again"), options)),
    ).toEqual(BUSY);
  });

  it("waits for a live lock on another machine, whose process it can't see", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const { clock, options } = fakeClock();
    await writeFile(path, heldBy(4242, clock.at, "elsewhere"));
    const nobody = { ...options, alive: () => false };
    expect(
      await rejectionOf(withWriteLock(repoDir, async () => Promise.resolve("mine"), nobody)),
    ).toEqual(BUSY);
  });

  it("doesn't remove a lock another process took over from it", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const theirs = heldBy(4242, Date.now());
    await withWriteLock(repoDir, async () => {
      await writeFile(path, theirs);
    });
    expect(await readFile(path, "utf8")).toBe(theirs);
  });

  it("stops waiting for another process when the caller does", async () => {
    const repoDir = await gitRepo();
    const { path } = await lockFileFor(repoDir);
    const caller = new AbortController();
    const { clock, options } = fakeClock(async (sleeps) => {
      if (sleeps === 2) {
        caller.abort();
      }
      return Promise.resolve();
    });
    await writeFile(path, heldBy(4242, clock.at));
    const waiting = withWriteLock(repoDir, async () => Promise.resolve("mine"), {
      ...options,
      signal: caller.signal,
    });
    const stopped = await rejectionOf(waiting);
    const reason: unknown = caller.signal.reason;
    expect(stopped).toMatchObject({
      name: "CommandError",
      code: "upstream",
      message: "The caller stopped waiting, so Dipper made no change.",
      cause: reason,
    });
    expect(clock.sleeps).toBe(2);
  });

  it("stops waiting its turn in this process when the caller does, and keeps the order", async () => {
    const repoDir = await gitRepo();
    const first = gate();
    const caller = new AbortController();
    const order: string[] = [];
    const a = withWriteLock(repoDir, async () => {
      await first.promise;
      order.push("a");
    });
    const b = withWriteLock(repoDir, async () => Promise.resolve(order.push("b")), {
      signal: caller.signal,
    });
    const c = withWriteLock(repoDir, async () => Promise.resolve(order.push("c")));
    caller.abort();
    const stopped = await rejectionOf(b);
    const reason: unknown = caller.signal.reason;
    expect(stopped).toMatchObject({
      name: "CommandError",
      code: "upstream",
      message: "The caller stopped waiting, so Dipper made no change.",
      cause: reason,
    });
    expect(order).toEqual([]);
    first.resolve(undefined);
    await Promise.all([a, c]);
    expect(order).toEqual(["a", "c"]);
  });
});
