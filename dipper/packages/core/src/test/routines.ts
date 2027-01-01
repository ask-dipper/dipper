// Routines run without an AI model: a stand-in for the agent, and the minute's look for what is due.
import type { Context } from "../command.ts";
import { kept } from "../kept.ts";
import { everyCommand } from "../registry.ts";
import { startDue } from "../routines/due.ts";
import { plainWorks } from "../routines/plain.ts";
import type { RoutineRunner } from "../routines/runner.ts";
import { routineWork } from "../routines/task.ts";
import { openJobs } from "../jobs/open.ts";
import { drain } from "../jobs/run.ts";
import { taskParts } from "../routines/begin.ts";
import { quickRoom } from "../sandbox/turns.ts";

/** An agent whose turns all report at once, unless the test says otherwise. */
export function fakeRunner(over: Partial<RoutineRunner> = {}): RoutineRunner {
  return {
    createConversation: async () => Promise.resolve("chat"),
    hasConversation: async () => Promise.resolve(true),
    off: async () => Promise.resolve(undefined),
    start: async ({ delivery, updatedAt }) =>
      Promise.resolve({
        conversation: "chat",
        turn: { beforeCost: 0, timezone: "UTC", delivery, updatedAt },
      }),
    look: async () =>
      Promise.resolve({
        ...{ outcome: "ran", summary: "Checked", error: null },
        ...{ conversation: "chat", costUsd: 0.02 },
      }),
    turnEnds: async () => new Promise(() => undefined),
    ...over,
  };
}

type Place = Pick<Context, "repoDir" | "routines" | "work" | "now" | "timezone">;

/**
 * Looks for what is due, as each minute does, then moves it until it waits: once to start the turn,
 * and once more half a minute later to see how it went. The jump stays under a job's lease of a
 * minute, or a second server would take a run the first is still starting. Gives how many started.
 */
export async function dueRoutines(
  place: Place,
  runner: RoutineRunner | undefined,
  contextOf?: (person: string) => Promise<Context>,
): Promise<number> {
  const store = kept(place.routines, "Routines are");
  let later = 0;
  const now = (): Date => new Date(place.now().getTime() + later);
  const work = kept(place.work, "Work that waits is");
  const nobody = async () => Promise.reject(new Error("The test gave no context for a task."));
  const parts = taskParts(everyCommand, contextOf ?? nobody);
  const works = [
    ...(runner
      ? [routineWork({ store, work, runner: async () => Promise.resolve(runner), tasks: parts })]
      : []),
    ...(contextOf ? plainWorks(store, everyCommand, contextOf) : []),
  ];
  const chat = runner !== undefined && (await runner.off()) === undefined;
  const jobs = openJobs({ ...place, now }, works, quickRoom);
  const report = (error: unknown): never => {
    throw error;
  };
  const { timezone } = place;
  const started = await startDue({
    jobs,
    store,
    timezone,
    chat,
    report,
  });
  await drain(jobs);
  later = 30_000;
  await drain(jobs);
  return started.length;
}
