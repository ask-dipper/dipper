// Starts a routine on demand and records its run through the scheduler's outcome handling.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { skipMessage } from "./decide.ts";
import { ownedRoutine, routinesOf } from "./lifecycle.ts";
import type { RoutineNotStarted } from "./runner.ts";
import type { RoutineRunStarted } from "./schema.ts";
import { lastSummaryOf, recordRoutineOutcome } from "./validate.ts";

function runFailure(result: RoutineNotStarted): CommandError {
  if (result.outcome === "skipped") {
    const code = result.reason === "ceiling" ? "forbidden" : "conflict";
    return new CommandError(code, skipMessage(result.reason));
  }
  return new CommandError(result.fatal ? "not_found" : "upstream", result.error);
}

export async function runRoutineNow(context: Context, id: string): Promise<RoutineRunStarted> {
  const routine = await ownedRoutine(context, id, "run it");
  if (routine.state === "completed") {
    throw new CommandError(
      "invalid_input",
      "A completed one-off routine cannot run again. Create a new routine instead.",
    );
  }
  const runner = context.routineRunner;
  if (runner === undefined) {
    throw needsWebServer(
      context,
      "Running a routine now",
      "This Dipper has no AI model to run a routine with. Name one under models.primary in dipper.config.yaml, then restart the web server.",
    );
  }
  const store = routinesOf(context);
  const at = context.now();
  const requestId = `routine:${routine.id}:manual:${at.toISOString()}`;
  const previousRun = await lastSummaryOf(store, routine);
  let target = routine;
  const start = await runner.start(routine, {
    requestId,
    at,
    previousRun,
    onSettled: async (result) =>
      recordRoutineOutcome(store, target, { at, requestId, result, runner }),
  });
  if ("outcome" in start) {
    await recordRoutineOutcome(store, routine, { at, requestId, result: start, runner });
    throw runFailure(start);
  }
  if (routine.conversation === null) {
    await store.setConversation(routine.id, start.conversation);
    target = { ...routine, conversation: start.conversation };
  }
  return { id: routine.id, conversation: start.conversation, status: "started" };
}
