// workflow.list, workflow.get and workflow.run (concept/workflows.md). workflow.draft and
// workflow.remove are beside them (workflow-drafts.ts), and run.get shows how a run stands.
import Type from "typebox";
import { personOf } from "../access/person.ts";
import { defineCommand, type Command, type Commands, type Context } from "../command.ts";
import { kept } from "../kept.ts";
import { start } from "../kernel/runs.ts";
import { isAsking, isOver } from "../kernel/schema.ts";
import { pause } from "../loads/waiting.ts";
import { workflowUserNames } from "../model-use-names.ts";
import { NOTHING, strict } from "../strict.ts";
import { callerOf, openWork, refusing } from "../tasks/open.ts";
import { WorkRun } from "../tasks/schema.ts";
import type { FindWorkflow } from "../workflows/check.ts";
import {
  aroundOf,
  noWorkflow,
  published,
  readWorkflow,
  workflowNames,
} from "../workflows/files.ts";
import { Given, Workflow, WorkflowName } from "../workflows/schema.ts";
import { WORKFLOW_TASK } from "../workflows/steps.ts";
import { workFor } from "../workflows/start.ts";
import { workflowDrafts } from "../workflows/stored.ts";
import { workflowTasks } from "../workflows/task.ts";
import { readRunOf } from "../workflows/view.ts";
import { workflowDraftCommands } from "./workflow-drafts.ts";

const Problems = Type.Optional(
  Type.Array(Type.String(), { description: "Why it can't run, when its file is wrong." }),
);

const workflowList = defineCommand({
  name: "workflow.list",
  description:
    "Lists the workflows you can run with workflow.run: saved lists of steps, where a step can use what an earlier one gave.",
  input: NOTHING,
  output: Type.Array(
    Type.Object({
      name: Type.String(),
      title: Type.String(),
      about: Type.Optional(Type.String()),
      problems: Problems,
    }),
  ),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, { repoDir }) => ({
    result: await Promise.all(
      (await workflowNames(repoDir)).map(async (name) => {
        const checked = await readWorkflow(repoDir, name);
        if (checked === undefined || "problems" in checked) {
          return { name, title: name, problems: [...(checked?.problems ?? [])] };
        }
        const { title, about } = checked.value;
        return { name, title, ...(about === undefined ? {} : { about }) };
      }),
    ),
  }),
});

const workflowGet = defineCommand({
  name: "workflow.get",
  description:
    "Returns one published workflow: what it is given, each step and what that runs, what it gives, and what runs it.",
  input: Type.Object({ name: WorkflowName }, strict),
  output: Type.Object({
    name: Type.String(),
    ...Workflow.properties,
    usedBy: Type.Array(Type.String()),
  }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ name }, context) => {
    const flow = await published(context.repoDir)(name);
    if (flow === undefined) {
      throw noWorkflow(name);
    }
    return { result: { name, ...flow, usedBy: await workflowUserNames(context, name) } };
  },
});

/** How long workflow.run waits for a run to end or to ask, in seconds, unless told. */
const WAIT = { usual: 8, most: 50 };
const LOOK_MS = 250;

/** Waits until the run ends or a step asks, for as long as asked. The server does the work. */
async function shown(context: Context, id: string, seconds: number): Promise<WorkRun> {
  const store = kept(context.work, "Work that waits is");
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until && context.signal?.aborted !== true) {
    const [run, steps] = await Promise.all([store.read(id), store.children(id)]);
    if (run === undefined || isOver(run) || steps.some(isAsking)) {
      break;
    }
    await pause(LOOK_MS, context.signal);
  }
  return readRunOf(context, id);
}

/** The published ones, or the drafts the person can see in their place. */
const finderOf =
  (context: Context, draft: boolean): FindWorkflow =>
  async (name) => {
    const drafted = draft ? await workflowDrafts.visible(context, name) : undefined;
    if (drafted === undefined) {
      return published(context.repoDir)(name);
    }
    const { name: _name, ...flow } = drafted.definition;
    return flow;
  };

const RunInput = Type.Object(
  {
    name: WorkflowName,
    input: Type.Optional(
      Type.Record(Type.String(), Given, {
        description: "What it is given, by name, as workflow.get lists it.",
      }),
    ),
    draft: Type.Optional(
      Type.Boolean({ description: "Run the drafts you can see, of it and of any it runs." }),
    ),
    seconds: Type.Optional(
      Type.Integer({
        minimum: 0,
        maximum: WAIT.most,
        description: `How long to wait for it to end or to ask you something. ${String(WAIT.usual)}, unset. It carries on either way.`,
      }),
    ),
  },
  strict,
);

/** Starts a run as the caller, once nothing in it is wrong. */
async function begin(
  context: Context,
  commands: Commands,
  { name, input = {}, draft = false }: Type.Static<typeof RunInput>,
): Promise<string> {
  const around = aroundOf(context.repoDir, commands, finderOf(context, draft));
  const owner = personOf(context);
  const work = await workFor(around, { name, given: input, owner, tells: true });
  const never = async (): Promise<never> =>
    Promise.reject(new Error("Only the server does a workflow's steps."));
  const store = kept(context.work, "Work that waits is");
  const k = openWork(context, workflowTasks({ store, commands, contextOf: never, tell: never }));
  return refusing(
    start(k, callerOf(context), {
      task: WORKFLOW_TASK,
      input: work,
      origin: `workflow:${name}`,
    }),
  );
}

export function workflowCommands(commands: Commands): Command[] {
  const workflowRun = defineCommand({
    name: "workflow.run",
    description:
      "Runs a workflow as you, one step after another, and returns the run with each step and how it stands. It carries on by itself after this returns, over a restart too. A step that changes something waits for your yes, here or in Inbox. An edit never changes a run under way. Read it again with run.get, and try a failed one again with run.retry, which repeats nothing that was done.",
    guidance:
      "Read workflow.get first for what it takes. If the run is still going, say so and give its id. If a step asks, tell the person what it would do and that the question is in their Inbox. Never answer for them.",
    input: RunInput,
    output: WorkRun,
    effects: "write",
    unasked: true,
    role: "viewer",
    mcp: false,
    example: { name: "weekly_groups", input: { from: "2026-01-05" } },
    run: async (input, context) => {
      const id = await begin(context, commands, input);
      return { result: await shown(context, id, input.seconds ?? WAIT.usual) };
    },
  });
  return [workflowList, workflowGet, workflowRun, ...workflowDraftCommands(commands)];
}
