// Starts a routine on demand and records its run through the scheduler's outcome handling.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { ownedRoutine, routinesOf } from "./lifecycle.ts";
import type { RoutineRunResult, StartedRoutineRun } from "./runner.ts";
import type { RoutineRunStarted } from "./schema.ts";
import { lastSummaryOf, recordRoutineOutcome } from "./validate.ts";

function runFailure(started: StartedRoutineRun, result: RoutineRunResult): CommandError {
  const error = result.error ?? started.error;
  if (started.status === "skipped") {
    const code = result.skipKind === "busy" ? "conflict" : "forbidden";
    return new CommandError(code, error ?? "The routine was skipped.");
  }
  const code = result.fatal === true ? "not_found" : "upstream";
  return new CommandError(code, error ?? "The routine couldn't start.");
}

export async function runRoutineNow(context: Context, id: string): Promise<RoutineRunStarted> {
  const routine = await ownedRoutine(context, id, "run it");
  if (routine.state === "completed") {
    throw new CommandError(
      "invalid_input",
      "A completed one-off routine cannot run again. Create a new routine instead.",
    );
  }
  const runner = kept(context.routineRunner, "Running a routine now is");
  const store = routinesOf(context);
  const at = context.now();
  const requestId = `routine:${routine.id}:manual:${at.toISOString()}`;
  const previousRun = await lastSummaryOf(store, routine);
  let target = routine;
  const started = await runner.start(routine, {
    requestId,
    at,
    previousRun,
    onSettled: async (result) =>
      recordRoutineOutcome(store, target, { at, requestId, result, runner }),
  });
  if (started.status !== "started" || started.conversation === null) {
    const result = await started.settled;
    await recordRoutineOutcome(store, routine, { at, requestId, result, runner });
    throw runFailure(started, result);
  }
  if (routine.conversation === null) {
    await store.setConversation(routine.id, started.conversation);
    target = { ...routine, conversation: started.conversation };
  }
  return { id: routine.id, conversation: started.conversation, status: "started" };
}
