// The jobs as a process that nobody is signed in to has them: every kind it can do, each as whoever
// the job is for, with the access they have now.
import { pagesUrlOf } from "../config.ts";
import type { Context } from "../command.ts";
import { openJobs } from "../jobs/open.ts";
import { Refused, type Jobs } from "../jobs/run.ts";
import { everyCommand } from "../registry.ts";
import { taskParts } from "../routines/begin.ts";
import { checkWork } from "../routines/checks/task.ts";
import { routineEmail } from "../routines/mailing.ts";
import { plainWorks } from "../routines/plain.ts";
import { routineWork } from "../routines/task.ts";
import { quickRoom } from "../sandbox/turns.ts";
import { checkParts, mailFor } from "./checks.ts";
import { ownerContext } from "./owner.ts";
import type { Setting } from "./setting.ts";

/** `report` is told of a failure in a check, by default the process's own log. */
export function jobsOf(
  setting: Setting,
  now: () => Date,
  report = (error: unknown): void => {
    setting.services.report("checks", error);
  },
): Jobs {
  const { config, stores, services } = setting;
  const { repoDir } = config;
  const { agent, connections, mcp } = services;
  const email = routineEmail(mailFor(setting), { repoDir, pagesUrl: pagesUrlOf(config) });
  const store = { ...stores.routines, email, report };
  const contextOf = async (person: string): Promise<Context> => {
    const context = await ownerContext(config, person, { stores, connections, mcp });
    if (context === undefined) {
      throw new Refused("Its owner is no longer listed in access.yaml.");
    }
    // A task may show an app's summary, which only the web server's AI model writes.
    const summaryWriter = (await agent?.())?.summaryWriter;
    return { ...context, now, summaryWriter };
  };
  const works = [
    checkWork(checkParts(setting, report)),
    ...plainWorks(store, everyCommand, contextOf),
    ...(agent === undefined
      ? []
      : [
          routineWork({
            ...{ store, work: stores.work, tasks: taskParts(everyCommand, contextOf) },
            runner: async () => (await agent()).routineRunner,
          }),
        ]),
  ];
  return openJobs({ repoDir, work: stores.work, now }, works, quickRoom);
}
