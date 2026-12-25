// Checks on an app's function datasets (concept/datasets.md#function-datasets): what the app's file
// alone says, and before it is published, whether its functions are there and take what it gives.
import { isAnalysis, kpi, type App, type Component, type FunctionDataset } from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import { wrongCall } from "../functions/arguments.ts";
import { foundFunction, publishedFunction, wholeBundle } from "../functions/shared.ts";
import { cardReads } from "./filter-sources.ts";

/** With comparisons they make 16 runs, which one person's line holds (sandbox/turns.ts). */
const MOST = 8;

/** The app's function datasets, with their names. */
export const functionDatasets = (app: App): [string, FunctionDataset][] =>
  Object.entries(app.datasets ?? {}).flatMap(([name, dataset]): [string, FunctionDataset][] =>
    dataset.source === "function" ? [[name, dataset]] : [],
  );

/** What the app's own file gets wrong about them. */
export function functionDatasetProblems(app: App, components: readonly Component[]): string[] {
  const count = functionDatasets(app).length;
  const badges = components.filter(
    (component) =>
      kpi.is(component) &&
      component.homeBadge !== undefined &&
      cardReads(component).some(({ name }) => isAnalysis(app.datasets ?? {}, name)),
  );
  return [
    ...(count > MOST
      ? [
          `The app has ${String(count)} function datasets, and an app can have ${String(MOST)}, so the page doesn't wait on too many runs. Return more columns from one function, or split the app.`,
        ]
      : []),
    ...badges.map(
      ({ id }) =>
        `${id} has a homeBadge and shows what a Python function worked out, and a badge on Home has no room to say it is Analysis. Remove the homeBadge.`,
    ),
  ];
}

/** Why the dataset's function, as published, can't work it out, or undefined when it can. */
async function publishedProblem(
  repoDir: string,
  name: string,
  { function: used, tables, params = {} }: FunctionDataset,
): Promise<string | undefined> {
  const find = async (each: string) => foundFunction(await publishedFunction(repoDir, each), each);
  if ((await publishedFunction(repoDir, used)) === undefined) {
    return `Dataset ${name} uses ${used}, which isn't published. Publish the function first, with draft.publish.`;
  }
  const found = await find(used);
  try {
    if ((await wholeBundle(find, found)).reads) {
      return readsForItself(name, used);
    }
  } catch (error) {
    if (error instanceof CommandError) {
      return `Dataset ${name} can't use ${used}: ${error.message}`;
    }
    throw error;
  }
  const wrong = wrongCall(found.source, tables, params);
  return wrong === undefined ? undefined : `Dataset ${name}: ${used} can't take that. ${wrong}`;
}

/** What stops the app's functions, as published for everyone, from running. */
export async function publishedFunctionProblems(app: App, repoDir: string): Promise<string[]> {
  const problems = await Promise.all(
    functionDatasets(app).map(async ([name, dataset]) => publishedProblem(repoDir, name, dataset)),
  );
  return problems.filter((problem) => problem !== undefined);
}

export const readsForItself = (name: string, used: string): string =>
  `Dataset ${name} can't use ${used}, which reads for itself with dipper.query or dipper.call, so the app couldn't tell what it shows. Use a function that gets all its rows from tables.`;
