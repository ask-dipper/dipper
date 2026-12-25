// What a routine's run is to the kernel, whether it runs in a chat (task.ts) or not (plain.ts): who
// may run it, when it is too late to, and what it leaves behind.
import { nextTrigger, type InboxTrigger } from "../inbox/triggers.ts";
import type { TaskParts, Answer } from "../kernel/types.ts";
import { RoutineResult, RoutineWork, type StoredRoutine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** One look at a run. */
export interface Turn {
  readonly store: RoutineStore;
  readonly routine: StoredRoutine;
  readonly work: RoutineWork;
}

/** What the run is to keep. The message that started it has had its run. */
export async function over({ store, work }: Turn, result: RoutineResult): Promise<Answer> {
  if (work.message !== undefined) {
    await store.inbox?.consumed(work.routine, work.message);
  }
  return { result, outcome: result.outcome };
}

/** Why it never starts, though it was due: its message is gone, or its owner paused it since. */
function overtaken({ routine, work }: Turn, trigger: InboxTrigger | undefined): string | undefined {
  if (work.message !== undefined && trigger?.message !== work.message) {
    return "Skipped because its message was removed.";
  }
  return work.manual !== true && routine.state !== "active"
    ? "Skipped because it was paused."
    : undefined;
}

/** The message that starts it, if one does, or the answer of a run that is too late. */
export async function triggerOf(
  turn: Turn,
): Promise<{ readonly trigger: InboxTrigger | undefined } | { readonly late: Answer }> {
  const { store, routine, work } = turn;
  const trigger =
    work.message === undefined || store.inbox === undefined
      ? undefined
      : await nextTrigger(store.inbox, routine);
  const error = overtaken(turn, trigger);
  if (error === undefined) {
    return { trigger };
  }
  const { conversation } = routine;
  const skipped = {
    outcome: "skipped",
    summary: null,
    error,
    conversation,
    costUsd: null,
  } as const;
  return { late: await over(turn, { at: work.at, ...skipped }) };
}

type Shared = "input" | "output" | "changes" | "barred" | "look";

/** What every task that runs a routine says of itself. */
export const routineParts = (store: RoutineStore): Pick<TaskParts<typeof RoutineWork>, Shared> => ({
  input: RoutineWork,
  output: RoutineResult,
  // What it does asks for itself.
  changes: () => false,
  barred: async ({ routine }, person) => {
    const found = await store.get(routine);
    return found === undefined || found.owner === person
      ? undefined
      : "A routine runs only as its owner.";
  },
  look: async ({ routine }) => Promise.resolve({ words: "Run a routine", target: routine }),
});
