// Opens the kernel over a client's people: who is calling it, who a run's person is now, and
// what a refusal of its looks like to a command.
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey, personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { CallContext, Surface } from "../calls/caller.ts";
import { feedsModel } from "../surface.ts";
import { newBell, type Bell } from "../kernel/bell.ts";
import type { WorkStore } from "../kernel/store.ts";
import { Refused, type Caller, type Kernel, type Task } from "../kernel/types.ts";

/** How long a process may be silent before another takes its work. */
const LEASE_MS = 60_000;

/** One bell a store, so work a command starts is taken at once by this process's worker. */
const bells = new WeakMap<WorkStore, Bell>();

export interface WorkPlace {
  readonly repoDir: string;
  readonly work?: WorkStore | undefined;
  readonly now: () => Date;
}

/** The kernel over the client's people, for the tasks this process can do. */
export function openWork({ repoDir, work, now }: WorkPlace, tasks: readonly Task[]): Kernel {
  const store = kept(work, "Work that waits is");
  const bell = bells.get(store) ?? newBell();
  bells.set(store, bell);
  return {
    store,
    tasks: new Map(tasks.map((task) => [task.name, task])),
    person: async (id) => {
      const { people, routines } = parseAccess(await readAccessFile(repoDir));
      const person = [...people, ...routines].find(({ email }) => personKey(email) === id);
      return person && { name: person.routine ?? person.email, admin: person.admin };
    },
    now,
    leaseMs: LEASE_MS,
    bell,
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
