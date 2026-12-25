// The kernel's task that runs a workflow: it starts each step as a run of its own, one after
// another, and waits. A restart, a question and a week's wait are the kernel's to deal with.
import Type from "typebox";
import { Value } from "typebox/value";
import type { CallContext } from "../calls/caller.ts";
import type { Commands } from "../calls/command.ts";
import { isOver } from "../kernel/schema.ts";
import type { WorkStore } from "../kernel/store.ts";
import {
  defineTask,
  Refused,
  type Answer,
  type Call,
  type Start,
  type Task,
} from "../kernel/types.ts";
import { callOf, workflowIn } from "../tasks/call.ts";
import { problemsGiven, withDefaults } from "./check.ts";
import { fill, refOf, type Ref } from "./refs.ts";
import { Given, type When, type Workflow, type WorkflowStep } from "./schema.ts";
import {
  barredFor,
  finderFor,
  memoOf,
  STEP_TASK,
  stepTask,
  WORKFLOW_TASK,
  WorkflowWork,
  type WorkflowMemo,
} from "./steps.ts";

type Child = Call["runs"][number];
type Find = (ref: Ref) => Promise<unknown>;

/** A step that waits for its person, or that stopped the workflow. */
export interface Told {
  readonly owner: string;
  readonly title: string;
  /** The workflow's run, and the step's. */
  readonly run: string;
  readonly step: Pick<Child, "id" | "step" | "asks">;
  /** Why it stopped, or undefined while it asks. */
  readonly why?: string;
  readonly at: Date;
}

export interface WorkflowParts<C extends CallContext> {
  readonly store: WorkStore;
  readonly commands: Commands<C>;
  /** The person's context as they are now. */
  readonly contextOf: (person: string) => Promise<C>;
  /** Tells a workflow's person that it waits for them, or stopped. */
  readonly tell: (told: Told) => Promise<void>;
}

/** One look at a run. */
interface Turn extends Pick<WorkflowParts<CallContext>, "tell"> {
  readonly work: WorkflowWork;
  readonly flow: Workflow;
  readonly call: Call;
  readonly memo: WorkflowMemo;
  readonly find: Find;
}

/** A number, or how many rows there are. */
const numberOf = (value: unknown): number | undefined =>
  Array.isArray(value) ? value.length : typeof value === "number" ? value : undefined;

async function fits({ value, atLeast, below }: When, find: Find): Promise<boolean> {
  const ref = refOf(value);
  const number = ref === undefined ? undefined : numberOf(await find(ref));
  return (
    number !== undefined &&
    number >= (atLeast ?? Number.NEGATIVE_INFINITY) &&
    number < (below ?? Number.POSITIVE_INFINITY)
  );
}

/** Starts a step: a command with its input as written, or a workflow with its inputs filled in. */
async function startOf({ id, task, input }: WorkflowStep, turn: Turn): Promise<Start> {
  const { owner, flows } = turn.work;
  const name = workflowIn(task);
  if (name === undefined) {
    return {
      step: id,
      task: STEP_TASK,
      input: { owner, run: turn.call.id, ...callOf({ name: task, input }) },
    };
  }
  const flow = flows[name];
  const given = await fill(input, turn.find);
  if (flow === undefined || !Value.Check(Type.Record(Type.String(), Given), given)) {
    throw new Refused(`${id}: a workflow takes only text, numbers and dates.`);
  }
  const [problem] = problemsGiven(flow, given);
  if (problem !== undefined) {
    throw new Refused(`${id}: ${problem}`);
  }
  const work = { owner, name, flows, given: withDefaults(flow, given), tells: false };
  return { step: id, task: WORKFLOW_TASK, input: work };
}

const toldOf = ({ work, flow, call }: Turn, step: Child): Told => ({
  ...{ owner: work.owner, title: flow.title, run: call.id, step, at: call.now },
});

/** Waits for a step that is going, and passes on once what it asks. */
async function wait(turn: Turn, step: Child): Promise<Answer> {
  const { memo } = turn;
  const about = step.asks === null ? undefined : `${step.id}:${step.asks.seen}`;
  if (about === undefined || memo.told.includes(about)) {
    return { wait: { runs: true }, memo };
  }
  await turn.tell(toldOf(turn, step));
  return { wait: { runs: true }, memo: { ...memo, told: [...memo.told, about] } };
}

async function stopAt(turn: Turn, step: Child): Promise<Answer> {
  const { memo } = turn;
  if (memo.told.length > 0) {
    // Its question is over. If the step is tried again, it asks again.
    return { wait: { until: turn.call.now }, memo: { ...memo, told: [] } };
  }
  const why = `${step.step}: ${step.error ?? "It was stopped."}`;
  if (turn.work.tells) {
    await turn.tell({ ...toldOf(turn, step), why });
  }
  throw new Refused(why, `The step ${step.step} didn't work.`);
}

/** Does what comes next: starts a step, waits for one, or ends. */
async function next(turn: Turn): Promise<Answer> {
  const { flow, call, find } = turn;
  let { memo } = turn;
  for (const step of flow.steps.filter(({ id }) => !memo.skipped.includes(id))) {
    const run = call.runs.find((child) => child.step === step.id);
    if (run === undefined) {
      if (step.when !== undefined && !(await fits(step.when, find))) {
        memo = { ...memo, skipped: [...memo.skipped, step.id] };
        // Saved before anything goes on, since the steps after it look there.
        return { wait: { until: call.now }, memo };
      }
      return { wait: { runs: true }, start: [await startOf(step, turn)], memo };
    }
    if (!isOver(run)) {
      return await wait(turn, run);
    }
    if (run.state !== "done") {
      return await stopAt(turn, run);
    }
  }
  const output = flow.output === undefined ? null : await fill(flow.output, find);
  return { wait: { until: call.now }, memo: { ...memo, ended: { output } } };
}

/** Clears what the steps gave and asked. The log keeps what a person was shown. */
async function clearSteps(store: WorkStore, runs: readonly Child[]): Promise<void> {
  await store.change(
    runs.map(({ id }) => id),
    (rows) => ({
      put: [...rows.values()].map((row) => ({ ...row, result: null, question: null })),
      lines: [],
    }),
  );
}

function runTask<C extends CallContext>({ store, tell }: WorkflowParts<C>): Task {
  return defineTask({
    name: WORKFLOW_TASK,
    input: WorkflowWork,
    output: Type.Unknown(),
    // Each step that changes something asks for itself.
    changes: () => false,
    barred: async ({ owner }, person) => Promise.resolve(barredFor(owner, person)),
    look: async ({ name }) => Promise.resolve({ words: `Run the workflow ${name}`, target: name }),
    run: async (work, call) => {
      const flow = work.flows[work.name];
      if (flow === undefined) {
        throw new Refused(`There is no workflow called ${work.name}.`);
      }
      const memo = memoOf(call.memo);
      if (memo.ended !== undefined) {
        await clearSteps(store, call.runs);
        return { result: memo.ended.output, outcome: "Every step is done." };
      }
      return next({ tell, work, flow, call, memo, find: await finderFor(store, call.id) });
    },
  });
}

/** What it takes to run workflows: the workflow's own run, and the one that does a step. */
export const workflowTasks = <C extends CallContext>(parts: WorkflowParts<C>): Task[] => [
  runTask(parts),
  stepTask(parts),
];
