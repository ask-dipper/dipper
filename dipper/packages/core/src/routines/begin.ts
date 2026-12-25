// What a routine's run is to the kernel, whether it runs in a chat (task.ts) or not (plain.ts): who
// may run it, when it is too late to, and what it leaves behind.
import type { TaskParts, Answer } from "../kernel/types.ts";
import { RoutineResult, RoutineWork, type StoredRoutine } from "./schema.ts";
import type { RoutineStore } from "./store.ts";

/** One look at a run. */
export interface Turn {
  readonly store: RoutineStore;
  readonly routine: StoredRoutine;
  readonly work: RoutineWork;
}

export const over = (result: RoutineResult): Answer => ({ result, outcome: result.outcome });

/** The answer of a run that never starts, as its owner paused the routine since it was due. */
export function tooLate({ routine, work }: Turn): Answer | undefined {
  if (work.manual === true || routine.state === "active") {
    return undefined;
  }
  const { conversation } = routine;
  const error = "Skipped because it was paused.";
  return over({
    ...{ at: work.at, outcome: "skipped", summary: null, error, conversation, costUsd: null },
  });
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
