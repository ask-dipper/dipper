// Tasks joined together. To the kernel it is a task that waits for other runs.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Refused, type Answer, type Call, type Task } from "../kernel/types.ts";

/** Where an input takes a value from: "input.at", or "customers.rows" for what a step gave. */
const From = Type.Object({ $from: Type.String() }, { additionalProperties: false });

export const Workflow = Type.Object(
  {
    title: Type.String(),
    steps: Type.Array(
      Type.Object(
        {
          id: Type.String({ pattern: "^(?!input$)[a-z][a-z0-9_]*$" }),
          task: Type.String(),
          input: Type.Unknown(),
          /** Left out when the number is on the wrong side. What it would give is then null. */
          when: Type.Optional(
            Type.Object({
              $from: Type.String(),
              atLeast: Type.Optional(Type.Number()),
              below: Type.Optional(Type.Number()),
            }),
          ),
        },
        { additionalProperties: false },
      ),
      { minItems: 1 },
    ),
    output: Type.Optional(From),
    /** Messages the person when a step stops it. A routine already does this for its own. */
    tell: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export type Workflow = Static<typeof Workflow>;

const Input = Type.Object({ name: Type.String(), input: Type.Record(Type.String(), Type.Unknown()) });
/** The version it started with, so a later edit never changes a run that is under way. */
const Memo = Type.Object({ version: Type.Number() });

/** Mistakes that can be seen before anything runs, in the words of whoever wrote it. */
export function problemsIn(flow: Workflow, tasks: ReadonlyMap<string, unknown>): string[] {
  const known = new Set(["input"]);
  const problems: string[] = [];
  const look = (value: unknown, at: string): void => {
    if (Value.Check(From, value)) {
      const [first = ""] = value.$from.split(".");
      if (!known.has(first)) {
        problems.push(`${at} takes a value from ${first}, which is not a step before it.`);
      }
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach((each) => look(each, at));
    }
  };
  for (const { id, task, input, when } of flow.steps) {
    if (known.has(id)) problems.push(`Two steps are called ${id}.`);
    if (!tasks.has(task)) problems.push(`${id} uses ${task}, which is not a task.`);
    look(input, id);
    if (when !== undefined) look({ $from: when.$from }, id);
    known.add(id);
  }
  if (flow.output !== undefined) look(flow.output, "The output");
  return problems;
}

async function next(flow: Workflow, given: Record<string, unknown>, call: Call): Promise<Answer> {
  /** The run each finished step was, or null for one that was left out. */
  const ran = new Map<string, string | null>();
  /** A step's value stays where it is: the input points at it, so rows are never copied. */
  const linked = (value: unknown): unknown => {
    if (Value.Check(From, value)) {
      const [first = "", ...path] = value.$from.split(".");
      const run = ran.get(first);
      if (first !== "input") return run == null ? null : { $run: run, path };
      return path.reduce<unknown>((inside, key) => (inside as Record<string, unknown> | undefined)?.[key], given);
    }
    if (Array.isArray(value)) return value.map(linked);
    return typeof value === "object" && value !== null
      ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, linked(each)]))
      : value;
  };
  for (const { id, task, input, when } of flow.steps) {
    const run = call.runs.find(({ step }) => step === id);
    if (run === undefined) {
      if (when !== undefined) {
        const link = linked({ $from: when.$from }) as { $run: string; path: string[] } | number | null;
        const number = typeof link === "object" && link !== null ? await call.result(link.$run, link.path) : link;
        const wanted = typeof number === "number" && number >= (when.atLeast ?? -Infinity) && number < (when.below ?? Infinity);
        if (!wanted) {
          ran.set(id, null);
          continue;
        }
      }
      return { wait: { runs: true }, start: [{ step: id, task, input: linked(input) }] };
    }
    if (run.state === "failed" || run.state === "unknown" || run.state === "stopped") {
      const why = `${id}: ${run.error ?? run.state}`;
      const told = call.runs.find(({ step }) => step === `! ${why}`);
      if (flow.tell !== true || (told !== undefined && !["ready", "running", "waiting"].includes(told.state))) throw new Refused(why);
      const which = Object.values(given).filter((each) => typeof each === "string").join(", ");
      const input = { title: `${flow.title}: stopped`, body: `${which}\n${why}\nRun ${run.id}` };
      return { wait: { runs: true }, start: [{ step: `! ${why}`, task: "message.send", input }] };
    }
    if (run.state !== "done") return { wait: { runs: true } };
    ran.set(id, run.id);
  }
  return { result: flow.output === undefined ? null : linked(flow.output) };
}

export const workflow: Task = {
  name: "workflow.run",
  about: "Runs the steps of a saved workflow, one after another",
  input: Input,
  output: Type.Unknown(),
  changes: false, // Each step that changes something asks for itself.
  async run({ name, input }: Static<typeof Input>, call) {
    const pinned = Value.Check(Memo, call.memo) ? call.memo.version : undefined;
    const saved = await call.thing("workflow", name, pinned);
    if (saved === undefined || !Value.Check(Workflow, saved.body)) {
      throw new Refused(`There is no published workflow called ${name}.`);
    }
    const answer = await next(saved.body, input, call);
    return "wait" in answer ? { ...answer, memo: { version: saved.version } } : answer;
  },
};
