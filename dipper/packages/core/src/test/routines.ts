// Routines run without an AI model: a stand-in for the agent, and the minute's look for what is due.
import type { Context } from "../command.ts";
import { kept } from "../kept.ts";
import { everyCommand } from "../registry.ts";
import { startDue } from "../routines/due.ts";
import { plainTasks } from "../routines/plain.ts";
import type { RoutineRunner } from "../routines/runner.ts";
import { routineTask } from "../routines/task.ts";
import { openWork } from "../tasks/open.ts";
import { drain } from "../kernel/steps.ts";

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

type Place = Pick<Context, "repoDir" | "routines" | "alerts" | "work" | "now" | "timezone"> & {
  /** Says why a sign-in the routine was lent has ended. */
  readonly lenderGone?: (() => Promise<string | undefined>) | undefined;
};

/**
 * Looks for what is due, as each minute does, then moves it until it waits: once to start the turn,
 * and once more half a minute later to see how it went. The jump stays under the kernel's lease of a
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
  const tasks = [
    ...(runner ? [routineTask({ store, work, runner: async () => Promise.resolve(runner) })] : []),
    ...(contextOf ? plainTasks(store, everyCommand, contextOf) : []),
  ];
  const chat = runner !== undefined && (await runner.off()) === undefined;
  const kernel = openWork({ ...place, now }, tasks);
  const report = (error: unknown): never => {
    throw error;
  };
  const alerts = kept(place.alerts, "Alerts are");
  const { timezone, lenderGone } = place;
  const started = await startDue({
    kernel,
    store,
    alerts,
    timezone,
    chat,
    report,
    ...(lenderGone && { lenderGone }),
  });
  await drain(kernel);
  later = 30_000;
  await drain(kernel);
  return started.length;
}
