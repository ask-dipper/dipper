// Where a check stands after its earlier runs: what it last found, whether its owner was told, and
// how long it has failed. Its routine keeps this, as the runs themselves are deleted after 90 days
// (concept/alerts.md#history).
import type { WorkStore } from "../../kernel/store.ts";
import { checkRuns } from "../history.ts";
import type { StoredRoutine } from "../schema.ts";
import type { RoutineStore } from "../store.ts";
import type { CheckRun, CheckStanding } from "./schema.ts";

const NEW: CheckStanding = { answer: null, asOf: null, toldAt: null, failing: null };

/** Where it stands once this run is over. A skipped run changes nothing. */
export function afterRun(before: CheckStanding, run: CheckRun): CheckStanding {
  const { at, outcome, asOf, sent } = run;
  switch (outcome) {
    case "skipped":
      return before;
    case "failed": {
      const { since, count } = before.failing ?? { since: at, count: 0 };
      return { ...before, failing: { since, count: count + 1 } };
    }
    case "false":
      return { answer: outcome, asOf, toldAt: null, failing: null };
    case "true":
      return { answer: outcome, asOf, toldAt: sent ? at : before.toldAt, failing: null };
  }
}

interface Kept {
  readonly store: Pick<RoutineStore, "standing">;
  readonly work: WorkStore;
  /** The kernel's ID of the run that asks. */
  readonly run: string;
}

/** Worked out from the runs that are left, for a check whose runs saved none yet. */
async function fromRuns(
  work: WorkStore,
  { id, updatedAt }: Pick<StoredRoutine, "id" | "updatedAt">,
): Promise<CheckStanding> {
  const edited = new Date(updatedAt);
  return (await checkRuns(work, id))
    .filter(({ outcome, at }) => outcome !== "failed" || new Date(at) >= edited)
    .toReversed()
    .reduce(afterRun, NEW);
}

/**
 * Where the check stands as this run starts. Failures from before its owner last changed it or
 * turned it back on don't count. What they were told of does, or every edit would tell them again.
 */
export async function standingBefore(
  { store, work, run }: Kept,
  routine: Pick<StoredRoutine, "id" | "updatedAt">,
): Promise<CheckStanding> {
  const saved = await store.standing(routine.id);
  if (saved === undefined) {
    return fromRuns(work, routine);
  }
  const standing = saved.run === run ? saved.before : saved.after;
  const { failing } = standing;
  return failing !== null && new Date(failing.since) < new Date(routine.updatedAt)
    ? { ...standing, failing: null }
    : standing;
}
