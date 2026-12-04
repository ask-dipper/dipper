// Every write to an app's or a hub's draft runs under the client repo's write lock, which publish
// holds too. So a change never lands while a publish reads, commits, and deletes the draft: it
// waits, then starts from what the publish left. And the version a writer reads is still the
// draft's when it writes, so the store refuses a write only for a caller who read an older one.
import type { Context } from "../command.ts";
import { withWriteLock } from "../repo/lock.ts";
import { stale } from "./store.ts";

/**
 * Runs `change` under the write lock and returns the draft's new version. `change` reads the
 * draft, works out the next one, and writes it over the version it read.
 */
export async function changeStored(
  context: Context,
  id: string,
  change: () => Promise<number | undefined>,
): Promise<number> {
  return withWriteLock(
    context.repoDir,
    async () => {
      const version = await change();
      if (version === undefined) {
        throw stale(id);
      }
      return version;
    },
    { signal: context.signal },
  );
}

/**
 * Opens a draft for a reader, who holds no lock: `open(false)` reads it. A draft that a publish
 * left behind (release.ts) is opened again with `open(true)` under the write lock, where it is
 * deleted. Never call it while holding the lock, which it would wait for.
 */
export async function openUnheld<O>(
  context: Context,
  open: (held: boolean) => Promise<O>,
  left: (opened: O) => boolean,
): Promise<O> {
  const opened = await open(false);
  if (!left(opened)) {
    return opened;
  }
  return withWriteLock(context.repoDir, async () => open(true), { signal: context.signal });
}
