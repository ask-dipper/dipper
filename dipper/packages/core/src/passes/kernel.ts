// The kernel (work/) as a process that nobody is signed in to has it: every task it can do, each as
// whoever the work is for, with the access they have now.
import type { Context } from "../command.ts";
import type { Config } from "../config.ts";
import { serverRequestTask } from "../inbox/task.ts";
import { everyCommand } from "../registry.ts";
import { routineTask } from "../routines/task.ts";
import type { CommandStores } from "../store-types.ts";
import { openWork } from "../tasks/open.ts";
import type { Kernel } from "../work/types.ts";
import { ownerContext } from "./owner.ts";

interface Place {
  readonly config: Config;
  readonly stores: CommandStores;
  readonly services: {
    /** The in-app agent, which only the web server has. */
    readonly agent?: () => Promise<Pick<Context, "routineRunner">>;
  };
}

export function kernelOf({ config, stores, services }: Place, now: () => Date): Kernel {
  const { repoDir } = config;
  const { agent } = services;
  return openWork({ repoDir, work: stores.work, now }, [
    serverRequestTask(repoDir, everyCommand, async (person) =>
      ownerContext(config, person, stores),
    ),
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
