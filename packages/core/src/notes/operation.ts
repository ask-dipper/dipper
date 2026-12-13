import type { Context } from "../command.ts";
import { withWriteLock } from "../repo/lock.ts";
import { noteContext, type NoteContext } from "./objects.ts";

// Resolve the current objects under the same lock as app sharing, archive and removal.
// All SQLite work runs synchronously after those reads finish.
export async function writeContext<T>(
  ctx: Context,
  work: (scope: NoteContext) => T,
  withModel = false,
): Promise<T> {
  return withWriteLock(ctx.repoDir, async () => work(await noteContext(ctx, withModel)), {
    signal: ctx.signal,
  });
}
