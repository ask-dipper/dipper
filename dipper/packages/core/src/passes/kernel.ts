// The kernel (work/) as a process that nobody is signed in to has it: every task it can do, each as
// whoever the work is for, with the access they have now.
import type { Config } from "../config.ts";
import { serverRequestTask } from "../inbox/task.ts";
import { everyCommand } from "../registry.ts";
import type { CommandStores } from "../store-types.ts";
import { openWork } from "../tasks/open.ts";
import type { Kernel } from "../work/types.ts";
import { ownerContext } from "./owner.ts";

interface Place {
  readonly config: Config;
  readonly stores: CommandStores;
}

export function kernelOf({ config, stores }: Place, now: () => Date): Kernel {
  const { repoDir } = config;
  return openWork({ repoDir, work: stores.work, now }, [
    serverRequestTask(repoDir, everyCommand, async (person) =>
      ownerContext(config, person, stores),
    ),
  ]);
}
