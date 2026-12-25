// What each person may see of one piece of work (concept/work.md#who-sees-it).
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { CallContext } from "../calls/caller.ts";
import { isAsking, type Line, type Run } from "../kernel/schema.ts";
import type { WorkPlace } from "./open.ts";
import type { WorkRun } from "./schema.ts";

const outcomeOf = (lines: readonly Line[]): string | undefined =>
  lines.findLast(({ outcome }) => outcome !== null)?.outcome ?? undefined;

/** Its person sees all of it, and whoever asked sees what was asked and how it went. */
function detail(run: Run, lines: readonly Line[], mine: boolean): Partial<WorkRun> {
  const outcome = outcomeOf(lines);
  const asked = isAsking(run) ? run.question : null;
  return {
    ...(asked === null ? {} : { asks: asked.words, ...(mine ? { seen: asked.seen } : {}) }),
    ...(outcome === undefined ? {} : { outcome }),
    ...(mine && run.error !== null ? { error: run.error } : {}),
    ...(mine && run.result !== null ? { result: run.result } : {}),
  };
}

/** The work as this person may see it. An admin sees no more than that it is there. */
export async function readWork(
  context: Pick<CallContext, "person" | "surface"> & WorkPlace,
  id: string,
): Promise<WorkRun> {
  const store = kept(context.work, "Work that waits is");
  const run = await store.read(id);
  const me = personOf(context);
  const theirs = run !== undefined && [run.person, run.askedBy].includes(me);
  if (run === undefined || !(theirs || context.person.admin)) {
    throw new CommandError("not_found", "There is no such work.");
  }
  const { task, person, state, stuck, created: createdAt, ended: endedAt } = run;
  return {
    ...{ id, task, person, state, stuck, createdAt, endedAt },
    ...(theirs ? detail(run, await store.lines(id), run.person === me) : {}),
  };
}
