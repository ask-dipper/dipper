// Opens the kernel over a client's people: who is calling it, who a run's person is now, and
// what a refusal of its looks like to a command.
import { accessNames, EVERYONE, parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey, personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { CallContext, Surface } from "../calls/caller.ts";
import { feedsModel } from "../surface.ts";
import { newBell } from "../kernel/bell.ts";
import type { WorkStore } from "../kernel/store.ts";
import { Refused, type Caller, type Kernel, type Person, type Task } from "../kernel/types.ts";
import { weighedBy } from "../rules/file.ts";
import { ADMINS } from "../rules/schema.ts";

/** How long a process may be silent before another takes its work. */
const LEASE_MS = 60_000;

export interface WorkPlace {
  readonly repoDir: string;
  readonly work?: WorkStore | undefined;
  readonly now: () => Date;
}

/**
 * Everyone in access.yaml as the kernel knows them. Dipper's support account is in no group here,
 * since the company's own people agree to what is done in its name.
 */
export async function peopleOf(repoDir: string): Promise<ReadonlyMap<string, Person>> {
  const { people } = parseAccess(await readAccessFile(repoDir));
  return new Map(
    people.map(({ email: name, admin, support, groups }) => [
      personKey(name),
      {
        ...{ name, admin },
        groups: support
          ? []
          : [...groups.filter((group) => group !== ADMINS), EVERYONE, ...(admin ? [ADMINS] : [])],
      },
    ]),
  );
}

/** The kernel over the client's people, for the tasks this process can do. */
export function openWork({ repoDir, work, now }: WorkPlace, tasks: readonly Task[]): Kernel {
  return {
    store: kept(work, "Work that waits is"),
    tasks: new Map(tasks.map((task) => [task.name, task])),
    person: async (id) => (await peopleOf(repoDir)).get(id),
    rules: async (task) => {
      const { groups } = accessNames(await readAccessFile(repoDir));
      return weighedBy(repoDir, groups, task.replace(/^command:/, ""));
    },
    now,
    leaseMs: LEASE_MS,
    bell: newBell(),
  };
}

function viaOf(surface: Surface): Caller["via"] {
  if (surface.name === "schedule") {
    return "clock";
  }
  return feedsModel(surface) ? "agent" : "person";
}

/** Who the kernel says did it. An AI model's call is never the person's own answer. */
export const callerOf = (context: Pick<CallContext, "person" | "surface">): Caller => ({
  person: personOf(context),
  via: viaOf(context.surface),
});

/** Gives a refusal of the kernel's to the caller as a command's own. */
export async function refusing<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Refused) {
      throw new CommandError("conflict", error.message);
    }
    throw error;
  }
}
