// Checks on an app's function datasets (concept/datasets.md#function-datasets): what the app's file
// alone says, and before it is published, whether its functions are there and take what it gives.
import {
  isDerived,
  isUngoverned,
  kpi,
  type App,
  type Component,
  type FunctionDataset,
} from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import { wrongCall } from "../functions/arguments.ts";
import { foundFunction, publishedFunction, wholeBundle } from "../functions/shared.ts";
import { cardReads } from "./filter-sources.ts";

/** With comparisons they make 16 runs, which one person's line holds (sandbox/turns.ts). */
const MOST = 8;

/** Components that ask Cube or an AI model for more than a step's kept rows. */
const LIVE = new Set(["custom", "driver_tree", "dynamic_summary"]);

/** What an app may hold only as a notebook, or not as one (concept/notebooks.md#steps). */
export function analysisProblems(app: App, components: readonly Component[]): string[] {
  if (app.analysis !== true) {
    return Object.entries(app.datasets ?? {}).flatMap(([name, dataset]) =>
      dataset.source === "python" || dataset.source === "warehouse"
        ? [`Dataset ${name} has source: ${dataset.source}, which only a notebook can have.`]
        : isDerived(dataset) && dataset.shared !== undefined
          ? [`Dataset ${name} has shared, which only a notebook's step takes.`]
          : [],
    );
  }
  const whole = [
    ...(Object.keys(app.inputs ?? {}).length > 0
      ? ["has no inputs. Write values in its steps"]
      : []),
    ...(app.workbook !== undefined || app.custom !== undefined
      ? ["can't also be a spreadsheet or a custom app"]
      : []),
    ...(Array.isArray(app.layout) ? [] : ["lists its steps in order, so nothing fills the page"]),
  ];
  const cards = components.flatMap((component) =>
    LIVE.has(component.type)
      ? [`${component.id} is a ${component.type}, which a notebook can't show.`]
      : kpi.is(component) && (component.sparkline === true || component.homeBadge !== undefined)
        ? [`${component.id} is in a notebook, so it takes no sparkline or homeBadge.`]
        : [],
  );
  return [...whole.map((why) => `A notebook ${why}.`), ...cards];
}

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
      cardReads(component).some(({ name }) => isUngoverned(app.datasets ?? {}, name)),
  );
  return [
    ...(count > MOST
      ? [
          `The app has ${String(count)} function datasets, and an app can have ${String(MOST)}, so the page doesn't wait on too many runs. Return more columns from one function, or split the app.`,
        ]
      : []),
    ...badges.map(
      ({ id }) =>
        `${id} has a homeBadge and shows what a Python function worked out, and a badge on Home has no room to say it isn't governed. Remove the homeBadge.`,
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
  `Dataset ${name} can't use ${used}, which reads for itself with dipper.query, dipper.http, dipper.mcp or dipper.call, so the app couldn't tell what it shows. Use a function that gets all its rows from tables.`;
