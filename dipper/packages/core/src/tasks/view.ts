// What each person may see of one piece of work (concept/work.md#who-can-see-it).
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import type { CallContext } from "../calls/caller.ts";
import { isAsking, type Line, type Run } from "../kernel/schema.ts";
import type { ListRuns } from "../kernel/store.ts";
import type { WorkPlace } from "./open.ts";
import type { WorkList, WorkNote, WorkRun, WorkRunSummary } from "./schema.ts";

const outcomeOf = (lines: readonly Line[]): string | undefined =>
  lines.findLast(({ outcome }) => outcome !== null)?.outcome ?? undefined;

const notesOf = (lines: readonly Line[]): WorkNote[] =>
  lines.flatMap(({ what, body, at, by, via }) =>
    what === "noted" && body !== null ? [{ at, by, via, body }] : [],
  );

function workDetail(run: Run): Partial<WorkRun> {
  const { work } = run;
  if (work === null) {
    return {};
  }
  return {
    ...(work.summary === undefined ? {} : { summary: work.summary }),
    ...(work.steps === undefined ? {} : { steps: work.steps }),
    ...(work.artifacts === undefined ? {} : { artifacts: work.artifacts }),
  };
}

function ownDetail(run: Run, lines: readonly Line[]): Partial<WorkRun> {
  const notes = notesOf(lines);
  return {
    ...(run.title === null ? {} : { title: run.title }),
    ...(run.error === null ? {} : { error: run.error }),
    ...(run.result === null ? {} : { result: run.result }),
    ...workDetail(run),
    ...(notes.length === 0 ? {} : { notes }),
  };
}

/** Its person sees all of it, and whoever asked sees what was asked and how it went. */
function detail(run: Run, lines: readonly Line[], mine: boolean): Partial<WorkRun> {
  const outcome = outcomeOf(lines);
  const asked = isAsking(run) ? run.question : null;
  return {
    ...(asked === null ? {} : { asks: asked.words, ...(mine ? { seen: asked.seen } : {}) }),
    ...(outcome === undefined ? {} : { outcome }),
    ...(mine ? ownDetail(run, lines) : {}),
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
  const {
    task,
    person,
    state,
    stuck,
    created: createdAt,
    updated: updatedAt,
    ended: endedAt,
  } = run;
  return {
    ...{ id, task, person, state, stuck, createdAt, updatedAt, endedAt },
    ...(theirs ? detail(run, await store.lines(id), run.person === me) : {}),
  };
}

function summarize(run: Run, me: string): WorkRunSummary {
  const mine = run.person === me;
  const steps = run.work?.steps;
  return {
    id: run.id,
    task: run.task,
    person: run.person,
    state: run.state,
    stuck: run.stuck,
    createdAt: run.created,
    updatedAt: run.updated,
    endedAt: run.ended,
    ...(mine && run.title !== null ? { title: run.title } : {}),
    ...(mine && run.work?.summary !== undefined ? { summary: run.work.summary } : {}),
    ...(mine && steps !== undefined
      ? {
          stepsDone: steps.filter(({ status }) => status === "done").length,
          stepsTotal: steps.length,
        }
      : {}),
  };
}

/** Lists active and recent top-level runs visible to this person. */
export async function listWork(
  context: Pick<CallContext, "person" | "surface"> & WorkPlace,
  filter: Omit<ListRuns, "of"> = {},
): Promise<WorkList> {
  const store = kept(context.work, "Work that waits is");
  const me = personOf(context);
  const runs = await store.list({
    ...filter,
    of: context.person.admin ? undefined : me,
  });
  return { work: runs.map((run) => summarize(run, me)) };
}
