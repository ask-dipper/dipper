// workflows/<name>.yaml in the client repo: one published workflow each, and what a run takes along.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import type { CallContext } from "../calls/caller.ts";
import type { Commands } from "../calls/command.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { wrongCall } from "../functions/arguments.ts";
import { builtInFunctions, workspaceFunctions } from "../functions/shared.ts";
import { isRecord } from "../json.ts";
import { checkYaml, type Checked } from "../parse.ts";
import { checkRepoFile, type FileReport } from "../repo/files.ts";
import { innerOf, problemsIn, type Around, type FindWorkflow } from "./check.ts";
import { Workflow, type NamedWorkflow } from "./schema.ts";

const WORKFLOWS_FOLDER = "workflows";

export const workflowFile = (name: string): string => `${WORKFLOWS_FOLDER}/${name}.yaml`;

export const workflowText = ({ name, ...flow }: NamedWorkflow): string =>
  stringify(flow, { lineWidth: 100 });

const parse = (text: string): Checked<Workflow> => checkYaml(Workflow, text);

/** The names of the published ones, in order. */
export async function workflowNames(repoDir: string): Promise<string[]> {
  const files = await readdir(join(repoDir, WORKFLOWS_FOLDER)).catch(ifMissing<string[]>([]));
  return files
    .filter((file) => /^[a-z][a-z0-9_]{0,63}\.yaml$/u.test(file))
    .map((file) => file.slice(0, -".yaml".length))
    .toSorted();
}

export const readWorkflow = async (
  repoDir: string,
  name: string,
): Promise<Checked<Workflow> | undefined> => checkRepoFile(repoDir, workflowFile(name), parse);

/** Finds the published ones. Throws invalid_file for one whose file is broken. */
export const published =
  (repoDir: string): FindWorkflow =>
  async (name) => {
    const checked = await readWorkflow(repoDir, name);
    if (checked !== undefined && "problems" in checked) {
      throw new CommandError(
        "invalid_file",
        `${workflowFile(name)} has problems: ${checked.problems.join(" ")}`,
      );
    }
    return checked?.value;
  };

export const noWorkflow = (name: string): CommandError =>
  new CommandError(
    "not_found",
    `There is no published workflow called ${name}. See them with workflow.list.`,
  );

/** Which published workflows run this one, or this function, by name. */
export async function workflowsUsing(repoDir: string, task: string): Promise<string[]> {
  const read = await Promise.all(
    (await workflowNames(repoDir)).map(async (name) => ({
      name,
      checked: await readWorkflow(repoDir, name),
    })),
  );
  return read.flatMap(({ name, checked }) =>
    checked !== undefined &&
    "value" in checked &&
    checked.value.steps.some((step) => step.task === task)
      ? [name]
      : [],
  );
}

/** The workflow and every one it runs, by name, as they are now. A run keeps these. */
export async function withInner(
  name: string,
  find: FindWorkflow,
  from: readonly string[] = [],
): Promise<Record<string, Workflow>> {
  if (from.includes(name)) {
    throw new CommandError(
      "invalid_input",
      `These workflows run each other in a circle: ${[...from, name].join(", ")}.`,
    );
  }
  const flow = await find(name);
  if (flow === undefined) {
    throw noWorkflow(name);
  }
  const inner = await Promise.all(
    innerOf(flow).map(async (each) => withInner(each, find, [...from, name])),
  );
  return Object.fromEntries([[name, flow], ...inner.flatMap((each) => Object.entries(each))]);
}

/** What is wrong with a call to a function, from the functions as they are published. */
function functionsIn(repoDir: string): Around<CallContext>["functionProblem"] {
  const all = Promise.all([workspaceFunctions(repoDir), builtInFunctions()]);
  return async ({ task, input }) => {
    const name = task.startsWith("function:") ? task.slice("function:".length) : undefined;
    // An app keeps its own, which are found when the step runs.
    if (name === undefined || name.startsWith("apps.")) {
      return undefined;
    }
    const found = (await all).flat().find((each) => each.name === name);
    if (found === undefined) {
      return `there is no published function ${name}.`;
    }
    const { tables = {}, params = {} } = input;
    return isRecord(tables) && isRecord(params)
      ? wrongCall(found.source, tables, params)
      : undefined;
  };
}

/** What the steps of the client's workflows can use. */
export const aroundOf = <C extends CallContext>(
  repoDir: string,
  commands: Commands<C> | undefined,
  find: FindWorkflow = published(repoDir),
): Around<C> => ({ commands, find, functionProblem: functionsIn(repoDir) });

/** Every mistake in a workflow by its name, the ones that running each other makes among them. */
export async function mistakesIn<C extends CallContext>(
  { name, ...flow }: NamedWorkflow,
  around: Around<C>,
): Promise<string[]> {
  const problems = await problemsIn(flow, around);
  if (problems.length > 0) {
    return problems;
  }
  const find: FindWorkflow = async (each) => (each === name ? flow : around.find(each));
  try {
    await withInner(name, find);
    return [];
  } catch (error) {
    if (error instanceof CommandError) {
      return [error.message];
    }
    throw error;
  }
}

/** Checks each file, for workspace.validate. */
export async function validateWorkflows<C extends CallContext>(
  repoDir: string,
  commands: Commands<C> | undefined,
): Promise<FileReport[]> {
  const find: FindWorkflow = async (name) => {
    const checked = await readWorkflow(repoDir, name);
    return checked !== undefined && "value" in checked ? checked.value : undefined;
  };
  const around = aroundOf(repoDir, commands, find);
  return Promise.all(
    (await workflowNames(repoDir)).map(async (name) => {
      const checked = await readWorkflow(repoDir, name);
      const problems =
        checked === undefined || "problems" in checked
          ? (checked?.problems ?? [])
          : await mistakesIn({ name, ...checked.value }, around);
      return { file: workflowFile(name), problems };
    }),
  );
}
