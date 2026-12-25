// Starts a routine on demand and records its run through the scheduler's outcome handling.
import { chatOffNow } from "../ai-calls/chat-off.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { isLimit, skipMessage } from "./decide.ts";
import { ownedRoutine, routinesOf } from "./lifecycle.ts";
import type { RoutineNotStarted, RoutineRunner } from "./runner.ts";
import type { RoutineRunStarted } from "./schema.ts";
import { lastSummaryOf, recordRoutineOutcome } from "./validate.ts";

function runFailure(result: RoutineNotStarted): CommandError {
  if (result.outcome === "skipped") {
    const code = isLimit(result.reason) ? "forbidden" : "conflict";
    return new CommandError(code, result.error ?? skipMessage(result.reason));
  }
  return new CommandError(result.fatal ? "not_found" : "upstream", result.error);
}

/** What runs a routine, or the refusal that says why nothing does. */
async function runnerOf(context: Context): Promise<RoutineRunner> {
  const off = context.routineRunner === undefined ? await chatOffNow(context) : undefined;
  if (off !== undefined) {
    throw new CommandError("not_set_up", CHAT_OFF[off]);
  }
  if (context.routineRunner === undefined) {
    throw needsWebServer(
      context,
      "Running a routine now",
      "This Dipper has no AI model to run a routine with. An admin chooses one with ai.models.set, or in Settings under AI and API keys.",
    );
  }
  return context.routineRunner;
}

export async function runRoutineNow(context: Context, id: string): Promise<RoutineRunStarted> {
  const routine = await ownedRoutine(context, id, "run it");
  if (routine.state === "completed") {
    throw new CommandError(
      "invalid_input",
      "A completed one-off routine cannot run again. Create a new routine instead.",
    );
  }
  const runner = await runnerOf(context);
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
    if (start.outcome === "held") {
      throw new CommandError("not_set_up", start.error);
    }
    await recordRoutineOutcome(store, routine, { at, requestId, result: start, runner });
    throw runFailure(start);
  }
  if (routine.conversation === null) {
    await store.setConversation(routine.id, start.conversation);
    target = { ...routine, conversation: start.conversation };
  }
  return { id: routine.id, conversation: start.conversation, status: "started" };
}
