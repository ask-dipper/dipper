// The kernel as a process that nobody is signed in to has it: every task it can do, each as
// whoever the work is for, with the access they have now.
import { serverRequestTask } from "../inbox/task.ts";
import { everyCommand } from "../registry.ts";
import { plainTasks } from "../routines/plain.ts";
import { routineTask } from "../routines/task.ts";
import { withManagers } from "../routines/workspace.ts";
import { openWork } from "../tasks/open.ts";
import { Later, type Kernel } from "../kernel/types.ts";
import { checkTask } from "../routines/checks/task.ts";
import { chatTasks } from "../chat/allowed.ts";
import { checkParts, mailFor } from "./checks.ts";
import { ownerContext } from "./owner.ts";
import type { Setting } from "./setting.ts";

/** `report` is told of a failure in a check, by default the process's own log. */
export function kernelOf(
  setting: Setting,
  now: () => Date,
  report = (error: unknown): void => {
    setting.services.report("checks", error);
  },
): Kernel {
  const { config, stores, services } = setting;
  const { repoDir } = config;
  const { agent, connections, mcp } = services;
  const chat = services.chat?.();
  const contextOf = async (person: string) =>
    ownerContext(config, person, { stores, connections, mcp });
  const routines = { ...withManagers(stores.routines, repoDir), mail: mailFor(setting), report };
  return openWork({ repoDir, work: stores.work, now }, [
    checkTask(checkParts(setting, report)),
    ...(chat === undefined
      ? []
      : chatTasks(chat, { origins: stores.origins, work: stores.work, now })),
    serverRequestTask(repoDir, everyCommand, contextOf),
    ...plainTasks(routines, everyCommand, async (person) => {
      const context = await contextOf(person);
      if (context === undefined) {
        throw new Later("Its owner is no longer listed in access.yaml.", 1000);
      }
      // A task may show an app's summary, which only the web server's AI model writes.
      const summaryWriter = (await agent?.())?.summaryWriter;
      return { ...context, now, summaryWriter };
    }),
    ...(agent === undefined
      ? []
      : [
          routineTask({
            store: routines,
            work: stores.work,
            runner: async () => (await agent()).routineRunner,
            now,
          }),
        ]),
  ]);
}
