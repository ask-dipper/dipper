// Has routine runs that are still open look at how their turn went, when nobody could tell them that
// it ended. A server hears of that only from the turns it runs itself (task.ts).
import { wake } from "../kernel/runs.ts";
import { advance } from "../kernel/steps.ts";
import type { WorkStore } from "../kernel/store.ts";
import type { Kernel } from "../kernel/types.ts";
import { openRuns } from "./history.ts";
import type { Routine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** Has every open run look now, as a server starts. From then on it hears when their turns end. */
export async function lookAgain(store: RoutineStore, work: WorkStore, now: Date): Promise<void> {
  const open = await openRuns(work, await store.list());
  await wake(
    work,
    open.map(({ id }) => id),
    now.toISOString(),
  );
}

/**
 * Has the earlier runs in a routine's conversation look before another starts there. One whose turn
 * has ended then keeps its own reply and cost, not those of the run that comes after it.
 */
export async function settleEarlier(
  kernel: Kernel,
  store: RoutineStore,
  { conversation }: Pick<Routine, "conversation">,
): Promise<void> {
  if (conversation === null) {
    return;
  }
  for (const { id } of await openRuns(kernel.store, await store.list({ conversation }))) {
    await wake(kernel.store, [id], kernel.now().toISOString());
    await advance(kernel, id);
  }
}
