// The kernel as a process that nobody is signed in to has it: every task it can do, each as
// whoever the work is for, with the access they have now.
import type { Context } from "../command.ts";
import { serverRequestTask } from "../inbox/task.ts";
import { everyCommand } from "../registry.ts";
import { plainTasks } from "../routines/plain.ts";
import { routineTask } from "../routines/task.ts";
import { openWork } from "../tasks/open.ts";
import { Later, type Kernel } from "../kernel/types.ts";
import { alertTask } from "../alerts/task.ts";
import { chatTasks } from "../chat/allowed.ts";
import { alertParts } from "./alerts.ts";
import { orderTasks } from "../orders/task.ts";
import { ownerContext } from "./owner.ts";
import type { Setting } from "./setting.ts";

/** The person's context, once access.yaml lists them. */
async function present(
  contextOf: (person: string) => Promise<Context | undefined>,
  person: string,
): Promise<Context> {
  const context = await contextOf(person);
  if (context === undefined) {
    throw new Later("Its owner is no longer listed in access.yaml.", 1000);
  }
  return context;
}

/** `report` is told of a failure in an alert, by default the process's own log. */
export function kernelOf(
  setting: Setting,
  now: () => Date,
  report = (error: unknown): void => {
    setting.services.report("alerts", error);
  },
): Kernel {
  const { config, stores, services } = setting;
  const { repoDir } = config;
  const { agent } = services;
  const chat = services.chat?.();
  const contextOf = async (person: string) => ownerContext(config, person, stores);
  return openWork({ repoDir, work: stores.work, now }, [
    alertTask(alertParts(setting, report), stores.work),
    ...(chat === undefined ? [] : chatTasks(chat)),
    serverRequestTask(repoDir, everyCommand, contextOf),
    ...orderTasks({
      contextOf: async (person) => ({
        ...(await present(contextOf, person)),
        ...{ now, ...(services.mail === undefined ? {} : { inboxMail: services.mail }) },
      }),
    }),
    ...plainTasks({
      ...{ store: stores.routines, work: stores.work, commands: everyCommand },
      contextOf: async (person) => {
        const context = await present(contextOf, person);
        // What a workflow's step asks an AI model, the web server's answers while chat is on.
        const { quickWriter, aiCatalog } = (await agent?.()) ?? {};
        return { ...context, now, quickWriter, aiCatalog };
      },
    }),
    ...(agent === undefined
      ? []
      : [
          routineTask({
            store: stores.routines,
            work: stores.work,
            runner: async () => (await agent()).routineRunner,
          }),
        ]),
  ]);
}
