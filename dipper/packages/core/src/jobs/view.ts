// What each person may see of one job (concept/work.md#who-can-see-it).
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { CallContext } from "../calls/caller.ts";
import type { WorkPlace } from "./open.ts";
import type { Job } from "./schema.ts";
import type { WorkList, WorkRun, WorkRunSummary } from "./shown.ts";
import type { JobStore, ListJobs } from "./store.ts";

type Place = Pick<CallContext, "person" | "surface"> & WorkPlace;

const storeOf = ({ work }: Place): JobStore => kept(work, "Work that waits is");

const summarize = ({ id, kind, person, status, created, updated, ended }: Job): WorkRunSummary => ({
  ...{ id, task: kind, person, state: status },
  ...{ createdAt: created, updatedAt: updated, endedAt: ended },
});

/** A job this person may see: their own, or anyone's for an admin. */
async function visible(context: Place, id: string): Promise<Job> {
  const job = await storeOf(context).read(id);
  if (job === undefined || !(job.person === personOf(context) || context.person.admin)) {
    throw new CommandError("not_found", "There is no such work.");
  }
  return job;
}

/** The job as this person may see it. An admin sees no more of another's than that it is there. */
export async function readWork(context: Place, id: string): Promise<WorkRun> {
  const job = await visible(context, id);
  if (job.person !== personOf(context)) {
    return summarize(job);
  }
  const lines = await storeOf(context).lines(id);
  const outcome = lines.findLast((line) => line.outcome !== null)?.outcome ?? undefined;
  const { error, result } = job;
  return {
    ...summarize(job),
    ...(outcome === undefined ? {} : { outcome }),
    ...(error === null ? {} : { error }),
    ...(result === null ? {} : { result }),
  };
}

/** Lists the active and recent jobs this person may see. */
export async function listWork(
  context: Place,
  filter: Omit<ListJobs, "of"> = {},
): Promise<WorkList> {
  const of = context.person.admin ? undefined : personOf(context);
  return { work: (await storeOf(context).list({ ...filter, of })).map(summarize) };
}
