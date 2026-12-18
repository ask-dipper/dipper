import { CommandError } from "./errors.ts";

const queues = new Map<string, Promise<unknown>>();

/** Wait for earlier work on this key. A caller can leave the queue without releasing a
 * running job's place. Once started, the job decides when it is safe to stop. */
export async function inTurn<T>(
  key: string,
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const before = queues.get(key) ?? Promise.resolve();
  const done = Promise.withResolvers<undefined>();
  // A cancelled waiter may finish before its predecessor. Keep its place until both finish.
  const tail = before.then(async () => {
    await done.promise;
    if (queues.get(key) === tail) {
      queues.delete(key);
    }
  });
  queues.set(key, tail);
  try {
    await untilAborted(before, signal);
    return await work();
  } finally {
    done.resolve(undefined);
  }
}

/** Waits for the promise, or rejects as soon as the caller stops waiting. */
export async function untilAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (signal === undefined) {
    return promise;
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
    return await Promise.race([promise, stopped.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export function callerStopped(cause: unknown): CommandError {
  return new CommandError("upstream", "The caller stopped waiting, so Dipper made no change.", {
    cause,
  });
}
