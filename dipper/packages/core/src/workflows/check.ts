// What is wrong with a workflow, in the words of whoever writes it, before anything runs. Whether
// each person may run its commands is asked when they do.
import { IsObject } from "typebox";
import type { CallContext } from "../calls/caller.ts";
import type { Commands } from "../calls/command.ts";
import { listed } from "../listed.ts";
import { taggedProblems, type Problem } from "../schema/union-errors.ts";
import { callOf, runsAlone, workflowIn } from "../tasks/call.ts";
import { refOf, refsIn } from "./refs.ts";
import type { Given, When, Workflow, WorkflowInput, WorkflowStep } from "./schema.ts";

/** Whether the text is a day there is, such as 2026-02-28. */
function isDay(text: string): boolean {
  const time = /^\d{4}-\d{2}-\d{2}$/u.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** What is wrong with a value for an input, or undefined when nothing is. */
function misfit(name: string, { type }: WorkflowInput, value: unknown): string | undefined {
  if (type === "number") {
    return typeof value === "number" ? undefined : `${name} must be a number.`;
  }
  if (type === "text") {
    return typeof value === "string" ? undefined : `${name} must be text.`;
  }
  return typeof value === "string" && isDay(value)
    ? undefined
    : `${name} must be a date, such as 2026-01-31.`;
}

/**
 * What is wrong with what a run is given. `written` is for a step's input as the workflow has it,
 * where a "$…" value is read once it is known.
 */
export function problemsGiven(
  flow: Workflow,
  given: Readonly<Record<string, unknown>>,
  written = false,
): string[] {
  const inputs = flow.inputs ?? {};
  const unknown = Object.keys(given).filter((name) => !Object.hasOwn(inputs, name));
  const wrong = Object.entries(inputs).flatMap(([name, input]) => {
    const value = given[name] ?? input.default;
    if (value === undefined) {
      return [`It needs ${name}.`];
    }
    return written && refOf(value) !== undefined ? [] : (misfit(name, input, value) ?? []);
  });
  return [...(unknown.length === 0 ? [] : [`It takes no ${listed(unknown)}.`]), ...wrong];
}

/** What a run was given, with the defaults of what it wasn't. */
export const withDefaults = (
  flow: Workflow,
  given: Readonly<Record<string, Given>>,
): Record<string, Given> => ({
  ...Object.fromEntries(
    Object.entries(flow.inputs ?? {}).flatMap(([name, input]) =>
      input.default === undefined ? [] : [[name, input.default]],
    ),
  ),
  ...given,
});

function whenProblems(id: string, when: When | undefined): string[] {
  if (when === undefined) {
    return [];
  }
  return [
    ...(refOf(when.value) === undefined
      ? [`${id}'s when needs the value of an input or a step, such as "$customers.rows".`]
      : []),
    ...(when.atLeast === undefined && when.below === undefined
      ? [`${id}'s when needs atLeast, below, or both.`]
      : []),
  ];
}

/** Names used twice, and values taken from what isn't an input or an earlier step. */
function shapeProblems(flow: Workflow): string[] {
  const inputs = Object.entries(flow.inputs ?? {});
  const known = new Set(inputs.map(([name]) => name));
  const problems = inputs.flatMap(([name, input]) =>
    input.default === undefined
      ? []
      : (misfit(`The default of ${name}`, input, input.default) ?? []),
  );
  const later = new Set(flow.steps.map(({ id }) => id));
  const look = (value: unknown, who: string): void => {
    for (const { ref } of refsIn(value)) {
      if (!known.has(ref.name)) {
        const why = later.has(ref.name) ? "a step that isn't before it" : "no input or step";
        problems.push(`${who} uses $${ref.name}, which is ${why}.`);
      }
    }
  };
  for (const { id, input, when } of flow.steps) {
    if (known.has(id)) {
      problems.push(`Two things are called ${id}.`);
    }
    look([input, when?.value], id);
    problems.push(...whenProblems(id, when));
    known.add(id);
  }
  look(flow.output, "The output");
  return problems;
}

/** What JSON Schema says of a key that an object doesn't take, beside a word about the object. */
const NOT_TAKEN = "schema is false";

/** Whether one place in a value is the other, or holds it. */
const touches = (a: string, b: string): boolean =>
  a === b || a === "" || b === "" || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** What a command's schema says is wrong, apart from what depends on a value not yet known. */
function inputProblems<C extends CallContext>(
  { id, task, input }: WorkflowStep,
  commands: Commands<C>,
): string[] {
  const call = callOf({ name: task, input });
  const command = commands.find(call.command);
  if (command === undefined) {
    return [`${id} uses ${task}, which is no command.`];
  }
  if (!runsAlone(command) || command.name.startsWith("workflow.")) {
    const instead = command.name === "workflow.run" ? " Name it as workflow: and its name." : "";
    return [`${id} can't use ${task}, which doesn't run by itself.${instead}`];
  }
  const later = refsIn(call.input).map(({ at }) => at);
  // A key the command doesn't take, or one left out, is wrong whatever the values turn out to be.
  const wrongKey = ({ instancePath, message }: Problem): boolean =>
    IsObject(command.input) &&
    (instancePath === ""
      ? message.startsWith("must have required")
      : message === NOT_TAKEN && instancePath.lastIndexOf("/") === 0);
  return taggedProblems(command.input, call.input)
    .filter(({ message }) => message !== "must not have additional properties")
    .filter(
      (problem) => wrongKey(problem) || !later.some((at) => touches(at, problem.instancePath)),
    )
    .slice(0, 3)
    .map(({ instancePath, message }) => {
      const said = message === NOT_TAKEN ? "isn't something it takes" : message;
      return `${id}: ${instancePath === "" ? "its input" : instancePath} ${said}.`;
    });
}

/** Finds a workflow by its name. */
export type FindWorkflow = (name: string) => Promise<Workflow | undefined>;

/** What a workflow's steps can use. */
export interface Around<C extends CallContext> {
  /** Every command, or undefined to leave the commands' own inputs unchecked. */
  readonly commands: Commands<C> | undefined;
  readonly find: FindWorkflow;
  /** What is wrong with a call to a function, or undefined when nothing is. */
  readonly functionProblem: (step: WorkflowStep) => Promise<string | undefined>;
}

async function stepProblems<C extends CallContext>(
  step: WorkflowStep,
  { commands, find, functionProblem }: Around<C>,
): Promise<string[]> {
  const inner = workflowIn(step.task);
  if (inner === undefined) {
    const problem = await functionProblem(step);
    return [
      ...(problem === undefined ? [] : [`${step.id}: ${problem}`]),
      ...(commands === undefined ? [] : inputProblems(step, commands)),
    ];
  }
  const flow = await find(inner);
  return flow === undefined
    ? [`${step.id} uses the workflow ${inner}, which isn't published.`]
    : problemsGiven(flow, step.input, true).map((problem) => `${step.id}: ${problem}`);
}

/** Every mistake that shows before it runs. */
export async function problemsIn<C extends CallContext>(
  flow: Workflow,
  around: Around<C>,
): Promise<string[]> {
  const steps = await Promise.all(flow.steps.map(async (step) => stepProblems(step, around)));
  return [...shapeProblems(flow), ...steps.flat()];
}

/** The workflows this one runs, by name. */
export const innerOf = ({ steps }: Workflow): string[] => [
  ...new Set(steps.flatMap(({ task }) => workflowIn(task) ?? [])),
];
