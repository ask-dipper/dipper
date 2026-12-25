// A workflow's run as the run commands show it: each step, and how it stands.
import { Value } from "typebox/value";
import { personOf } from "../access/person.ts";
import type { CallContext } from "../calls/caller.ts";
import { kept } from "../kept.ts";
import { isAsking, type Run } from "../kernel/schema.ts";
import type { WorkPlace } from "../tasks/open.ts";
import type { WorkRun, WorkStep } from "../tasks/schema.ts";
import { readWork } from "../tasks/view.ts";
import { pathOf } from "../web/view.ts";
import type { WorkflowStep } from "./schema.ts";
import { memoOf, WorkflowWork } from "./steps.ts";

function stepOf(
  { id, task }: WorkflowStep,
  run: Run | undefined,
  skipped: readonly string[],
): WorkStep {
  if (run === undefined) {
    return { id, task, state: skipped.includes(id) ? "left_out" : "not_started" };
  }
  const asked = isAsking(run) ? run.question : null;
  return {
    ...{ id, task, state: run.state, run: run.id },
    ...(asked === null ? {} : { asks: asked.words, seen: asked.seen }),
    ...(run.error === null ? {} : { error: run.error }),
  };
}

/** The work as this person may see it, with its steps when it is their own workflow. */
export async function readRunOf(
  context: Pick<CallContext, "person" | "surface"> & WorkPlace,
  id: string,
): Promise<WorkRun> {
  const work = await readWork(context, id);
  const store = kept(context.work, "Work that waits is");
  const row = await store.read(id);
  if (row?.person !== personOf(context) || !Value.Check(WorkflowWork, row.input)) {
    return work;
  }
  const { flows, name } = row.input;
  const flow = flows[name];
  const { skipped } = memoOf(row.memo);
  const children = await store.children(id);
  return {
    ...work,
    title: flow?.title ?? name,
    page: pathOf({ page: "run", run: id }),
    steps: (flow?.steps ?? []).map((step) =>
      stepOf(
        step,
        children.find((child) => child.step === step.id),
        skipped,
      ),
    ),
  };
}
