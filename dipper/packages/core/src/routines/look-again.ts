// Has routine runs that are still open look at how their turn went, when nobody could tell them that
// it ended. A server hears of that only from the turns it runs itself (task.ts).
import { advance, wake, type Jobs } from "../jobs/run.ts";
import type { JobStore } from "../jobs/store.ts";
import { openRuns } from "./history.ts";
import type { Routine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** Has every open run look now, as a server starts. From then on it hears when their turns end. */
export async function lookAgain(store: RoutineStore, work: JobStore, now: Date): Promise<void> {
  for (const { id } of await openRuns(work, await store.list())) {
    await wake(work, id, now.toISOString());
  }
}

/**
 * Has the earlier runs in a routine's conversation look before another starts there. One whose turn
 * has ended then keeps its own reply and cost, not those of the run that comes after it.
 */
export async function settleEarlier(
  jobs: Jobs,
  store: RoutineStore,
  { conversation }: Pick<Routine, "conversation">,
): Promise<void> {
  if (conversation === null) {
    return;
  }
  for (const { id } of await openRuns(jobs.store, await store.list({ conversation }))) {
    await wake(jobs.store, id, jobs.now().toISOString());
    await advance(jobs, id);
  }
}
