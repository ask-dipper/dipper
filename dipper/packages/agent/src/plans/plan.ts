// A plan's steps against the runs they stand for (concept/chat.md#plans). A step that names a run
// takes its state from the run, so a tick never says "done" while a load still waits its turn.
import { statusFrom, type Plan, type PlanStep, type RunStatus } from "../browser.ts";

/** What a look at a run found: how it stands, that there is no such run, or nothing. */
export type RunLook =
  | { readonly found: true; readonly status: RunStatus }
  /** Dagster has no run by that id. */
  | { readonly found: false }
  /** The run couldn't be read, as where no Dagster is set up. The agent's word stands. */
  | undefined;

/** A step as the agent wrote it. */
type WrittenStep = Pick<PlanStep, "text" | "status" | "run">;

/** A plan as the agent wrote it. */
export interface WrittenPlan {
  readonly title: string;
  readonly steps: readonly WrittenStep[];
}

/** What the agent is told when a run changed what its step says. */
const WHY: Record<RunStatus, string> = {
  queued: "its run is still waiting its turn",
  running: "its run is still going",
  succeeded: "its run succeeded",
  failed: "its run failed",
  canceled: "its run was canceled",
};

/** The plan with each run's state, and what the agent should know about it. */
export interface CheckedPlan {
  readonly plan: Plan;
  /** A line for each step whose run says otherwise than the agent did. */
  readonly notes: readonly string[];
  /** A line for each step that names a run Dagster doesn't have. The plan isn't shown then. */
  readonly problems: readonly string[];
}

/** Read each run once per plan, then reconcile the steps in the order the agent wrote them. */
export async function checkedPlan(
  written: WrittenPlan,
  look: (run: string) => Promise<RunLook>,
): Promise<CheckedPlan> {
  const runs = new Set(written.steps.flatMap(({ run }) => run ?? []));
  const readings = new Map(
    await Promise.all(
      Array.from(runs, async (run): Promise<[string, RunLook]> => [run, await look(run)]),
    ),
  );
  const notes: string[] = [];
  const problems: string[] = [];
  const steps = written.steps.map(({ text, status, run }, index): PlanStep => {
    if (run === undefined) {
      return { text, status };
    }
    const found = readings.get(run);
    if (found === undefined) {
      return { text, status, run };
    }
    const place = `Step ${String(index + 1)} ("${text}")`;
    if (!found.found) {
      problems.push(
        `${place} names run ${run}, which Dagster doesn't have. Give the id load.start or a check returned, or leave run out.`,
      );
      return { text, status, run };
    }
    const now = statusFrom(found.status, status);
    if (now !== status) {
      notes.push(`${place} shows as ${now}, not ${status}: ${WHY[found.status]}.`);
    }
    return { text, status: now, run, ...(found.status === "queued" ? { queued: true } : {}) };
  });
  return { plan: { title: written.title, steps }, notes, problems };
}
