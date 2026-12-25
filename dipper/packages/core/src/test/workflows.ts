// The kernel a server runs workflows with, for tests that move it by hand.
import type { Context } from "../command.ts";
import { kept } from "../kept.ts";
import type { Kernel } from "../kernel/types.ts";
import { everyCommand } from "../registry.ts";
import { plainTasks } from "../routines/plain.ts";
import { openWork } from "../tasks/open.ts";

export function workflowKernel(
  place: Context,
  contextOf: (person: string) => Promise<Context>,
): Kernel {
  const work = kept(place.work, "Work that waits is");
  const store = kept(place.routines, "Routines are");
  return openWork(place, plainTasks({ store, work, commands: everyCommand, contextOf }));
}
