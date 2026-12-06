// One change to a client repo at a time (concept/edit-lifecycle.md). A change reads an app file,
// writes it, and commits it; two at once would lose one's edit, and git's index takes one commit
// at a time. Changes in this process wait their turn in a queue per repo. A lock file stops
// another process, such as the CLI beside the web server, from changing the repo meanwhile.
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { link, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { ifMissing } from "./files.ts";
import { revParseAtRoot } from "./git.ts";

/** How long a change waits for another process's change before giving up. */
export const WAIT_MS = 10_000;

/**
 * A lock this old from another machine, or one Dipper can't read, was left by a process that
 * stopped mid-change. A process on another machine can't be checked from here.
 */
export const STALE_MS = 5 * 60_000;

/**
 * A lock this old from a running process on this machine was left by a process that stopped, whose
 * number another process has since. A change that is still running keeps its lock until then.
 */
export const LIVE_STALE_MS = 60 * 60_000;

/** Removing a stale lock takes a moment, so a mark that one is under way this old was left behind. */
const BREAKING_STALE_MS = 10_000;

/** The longest pause between looks at another process's lock. */
const MAX_BACKOFF_MS = 500;

/** How a change waits. Tests pass a fake clock, so nothing waits on real time. */
export interface LockOptions {
  /** Fires when the caller stops waiting. A change that has started still finishes. */
  readonly signal?: AbortSignal | undefined;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Whether a process on this machine is still running. */
  readonly alive?: (pid: number) => boolean;
}

type Timing = Required<Omit<LockOptions, "signal">>;

/** This OS process's time origin, shared across its Node workers. */
const PROCESS_START = performance.timeOrigin;

/** Who holds a lock file. The token tells this holder's lock from a later one. */
const Holder = Type.Object({
  pid: Type.Integer(),
  host: Type.String(),
  at: Type.Number(),
  processStart: Type.Optional(Type.Number()),
  token: Type.String(),
});

/** What a change is told about the repo it holds. */
export interface Held {
  /** Whether the client repo is the root of its own git repo, where changes commit. */
  readonly gitRoot: boolean;
}

/** The tail of each repo's queue in this process, by the repo's real path. */
const queues = new Map<string, Promise<unknown>>();

type RepoOperation = "write" | "history-rebuild";

/**
 * Where a repo's lock file lives: inside its git folder, which git never commits, when the client
 * repo is its own git repo; otherwise in the temp folder, named for the repo's real path, so it
 * never sits among the client's files.
 */
export async function lockFileFor(
  repoDir: string,
  operation: RepoOperation = "write",
): Promise<{ readonly path: string; readonly gitRoot: boolean }> {
  const [inGit] = (await revParseAtRoot(repoDir, ["--git-path", `dipper-${operation}.lock`])) ?? [];
  if (inGit !== undefined) {
    return { path: resolve(await realpath(repoDir), inGit), gitRoot: true };
  }
  const key = createHash("sha256")
    .update(await realpath(repoDir))
    .digest("hex")
    .slice(0, 16);
  return { path: join(tmpdir(), `dipper-${operation}-${key}.lock`), gitRoot: false };
}

/**
 * Runs the work while no other change to the client repo can run, in this process or another.
 * Waits its turn behind changes in this process for as long as they take, and up to WAIT_MS for
 * another process's.
 */
export async function withWriteLock<T>(
  repoDir: string,
  work: (held: Held) => Promise<T>,
  options: LockOptions = {},
): Promise<T> {
  return withRepoOperationLock(repoDir, "write", work, options);
}

/** Serializes an operation across callers and processes that share the client repo. */
export async function withRepoOperationLock<T>(
  repoDir: string,
  operation: RepoOperation,
  work: (held: Held) => Promise<T>,
  options: LockOptions = {},
): Promise<T> {
  const timing: Timing = {
    now: options.now ?? Date.now,
    sleep: options.sleep ?? defaultSleep,
    alive: options.alive ?? isRunning,
  };
  // Found at once, so changes take their turns in the order they arrive.
  return inTurn(`${operation}:${realpathSync(repoDir)}`, options.signal, async () => {
    const { path, gitRoot } = await lockFileFor(repoDir, operation);
    const mine = await acquire(path, timing, options.signal);
    try {
      return await work({ gitRoot });
    } finally {
      await release(path, mine);
    }
  });
}

/** Runs the work after every change to the same repo that came before it in this process. */
async function inTurn<T>(
  key: string,
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const before = queues.get(key) ?? Promise.resolve();
  const done = Promise.withResolvers<undefined>();
  // The next change waits for this one and every one before it, even one whose caller gave up.
  const tail = before.then(async () => done.promise);
  queues.set(key, tail);
  try {
    await untilAborted(before, signal);
    return await work();
  } finally {
    done.resolve(undefined);
    if (queues.get(key) === tail) {
      queues.delete(key);
    }
  }
}

/** Waits for the promise, or rejects as soon as the caller stops waiting. */
async function untilAborted(
  promise: Promise<unknown>,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal === undefined) {
    await promise;
    return;
  }
  const stopped = Promise.withResolvers<never>();
  const onAbort = () => {
    stopped.reject(callerStopped(signal.reason));
  };
  if (signal.aborted) {
    onAbort();
  }
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await Promise.race([promise, stopped.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Takes the lock file, waiting while another live process holds it. Returns what it wrote. */
async function acquire(
  path: string,
  timing: Timing,
  signal: AbortSignal | undefined,
): Promise<string> {
  const deadline = timing.now() + WAIT_MS;
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted === true) {
      throw callerStopped(signal.reason);
    }
    const mine = holderNow(timing);
    if (await create(path, mine)) {
      return mine;
    }
    if (await takeOverStale(path, timing)) {
      continue;
    }
    if (timing.now() >= deadline) {
      throw new CommandError(
        "upstream",
        "Another change to this client's repo is still being saved. Try again in a moment.",
      );
    }
    await pause(timing, attempt, signal);
  }
}

async function pause(timing: Timing, attempt: number, signal: AbortSignal | undefined) {
  try {
    await timing.sleep(Math.min(25 * 2 ** attempt, MAX_BACKOFF_MS), signal);
  } catch (error) {
    throw signal?.aborted === true ? callerStopped(error) : error;
  }
}

/**
 * Creates the lock file with its holder already in it, or returns false when it exists. The holder
 * is written to a file of its own first and linked into place, which fails if the lock exists, so
 * no one ever reads a lock that is half written.
 */
async function create(path: string, holder: string): Promise<boolean> {
  const draft = `${path}.${randomUUID()}.new`;
  await writeFile(draft, holder, { flag: "wx" });
  try {
    await link(draft, path);
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) {
      return false;
    }
    throw error;
  } finally {
    await unlink(draft);
  }
}

/** This process as a lock file names its holder, now. */
function holderNow(timing: Timing): string {
  return JSON.stringify({
    pid: process.pid,
    host: hostname(),
    at: timing.now(),
    processStart: PROCESS_START,
    token: randomUUID(),
  });
}

/**
 * Removes a lock whose holder is gone, and says whether there is no lock now. A lock file is only
 * ever created and removed, never moved, so its place is never empty while it is held. Only one
 * process at a time removes a stale lock: it first takes a mark beside it, created as the lock is,
 * then removes the lock only if it is still the one it judged stale. Another process may have
 * taken that one over meanwhile and locked again.
 */
async function takeOverStale(path: string, timing: Timing): Promise<boolean> {
  const judged = await readIfThere(path);
  if (judged === undefined) {
    return true;
  }
  if (!(await isStale(path, judged, timing, LOCK_LIMITS))) {
    return false;
  }
  const breaking = `${path}.breaking`;
  const mark = holderNow(timing);
  if (!(await create(breaking, mark))) {
    await removeIfStale(breaking, timing);
    return false;
  }
  try {
    // Only the holder and the process with the mark remove a lock, so a lock that reads as the one
    // judged stale is that one. Its holder, if it was only slow, may remove it first.
    if ((await readIfThere(path)) === judged) {
      await unlink(path).catch(ifMissing(undefined));
    }
  } finally {
    await release(breaking, mark);
  }
  return true;
}

/** Removes a mark left by a process that stopped while it removed a stale lock. */
async function removeIfStale(breaking: string, timing: Timing): Promise<void> {
  const text = await readIfThere(breaking);
  if (text !== undefined && (await isStale(breaking, text, timing, BREAKING_LIMITS))) {
    await release(breaking, text);
  }
}

/** How old a lock is when it is stale: one whose holder runs on this machine, and any other. */
interface Limits {
  readonly live: number;
  readonly other: number;
}

const LOCK_LIMITS: Limits = { live: LIVE_STALE_MS, other: STALE_MS };
const BREAKING_LIMITS: Limits = { live: BREAKING_STALE_MS, other: BREAKING_STALE_MS };

async function isStale(
  path: string,
  text: string,
  timing: Timing,
  limits: Limits,
): Promise<boolean> {
  const holder = parseHolder(text);
  const age = timing.now() - (holder?.at ?? (await stat(path)).mtimeMs);
  if (holder?.host !== hostname()) {
    return age > limits.other;
  }
  // A restarted Dipper can get the same hostname and PID. New locks from this process,
  // including its other Node workers, carry this time origin. Old lock files lack it.
  if (holder.pid === process.pid && holder.processStart !== PROCESS_START) {
    return true;
  }
  return !timing.alive(holder.pid) || age > limits.live;
}

function parseHolder(text: string):
  | {
      readonly pid: number;
      readonly host: string;
      readonly at: number;
      readonly processStart?: number;
    }
  | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return Value.Check(Holder, parsed) ? parsed : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** Removes the lock file, or the mark, unless another process took it over as stale meanwhile. */
async function release(path: string, mine: string): Promise<void> {
  if ((await readIfThere(path)) === mine) {
    await unlink(path);
  }
}

async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) {
      return undefined;
    }
    throw error;
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** Whether a process on this machine is running. One owned by someone else still counts. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  await delay(ms, undefined, signal === undefined ? {} : { signal });
}

function callerStopped(cause: unknown): CommandError {
  return new CommandError("upstream", "The caller stopped waiting, so Dipper made no change.", {
    cause,
  });
}
