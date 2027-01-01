// Opens the jobs over a client's people: who is calling, whether a job's person is still here, and
// what a refusal looks like to a command.
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey, personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { CallContext, Surface } from "../calls/caller.ts";
import { feedsModel } from "../surface.ts";
import { Refused, type Jobs, type JobWork, type Places } from "./run.ts";
import type { Caller } from "./schema.ts";
import type { JobStore } from "./store.ts";

/** How long a process may be silent before another takes its jobs. */
const LEASE_MS = 60_000;

export interface WorkPlace {
  readonly repoDir: string;
  readonly work?: JobStore | undefined;
  readonly now: () => Date;
}

/** The client's jobs, for a process that can do these, and slow ones where it has places. */
export const openJobs = (
  { repoDir, work, now }: WorkPlace,
  works: readonly JobWork[] = [],
  places?: Places,
): Jobs => ({
  store: kept(work, "Work that waits is"),
  works: new Map(works.map((each) => [each.kind, each])),
  places,
  listed: async (person) => {
    const { people } = parseAccess(await readAccessFile(repoDir));
    return people.some(({ email }) => personKey(email) === person);
  },
  now,
  leaseMs: LEASE_MS,
});

function viaOf(surface: Surface): Caller["via"] {
  if (surface.name === "schedule") {
    return "clock";
  }
  return feedsModel(surface) ? "agent" : "person";
}

/** Who the log says did it. An AI model's call is never the person's own. */
export const callerOf = (context: Pick<CallContext, "person" | "surface">): Caller => ({
  person: personOf(context),
  via: viaOf(context.surface),
});

/** Gives a refusal to the caller as a command's own. */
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
