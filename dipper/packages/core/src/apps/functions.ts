// Finds functions by name, an app's own among them, and what uses one. The ones everyone shares are
// in functions/shared.ts.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readCustomPackage } from "./custom/draft.ts";
import { readApp } from "./files.ts";
import { functionDatasets } from "./function-datasets.ts";
import type { Context } from "../command.ts";
import { ifMissing } from "../errors.ts";
import {
  appOf,
  FOLDER,
  foundFunction,
  sharedFunction,
  usedBundle,
  wholeBundle,
  workspaceFunctions,
  type Bundle,
  type Find,
  type Found,
} from "../functions/shared.ts";
import { usesOf } from "../functions/source.ts";

/** The functions an app declares. Throws when the person can't open the app. */
export async function appFunctions(context: Context, app: string, draft = false): Promise<Found[]> {
  const pkg = await readCustomPackage(context, app, draft);
  return (pkg.app.custom?.capabilities.functions ?? []).flatMap((name) => {
    const source = pkg.files[`functions/${name}.py`];
    return source === undefined ? [] : [{ name: `apps.${app}.${name}`, source }];
  });
}

/** Finds the function, or throws not_found. With draft, a draft the person may see comes first. */
export async function findFunction(context: Context, name: string, draft = false): Promise<Found> {
  const app = appOf(name);
  const found =
    app === undefined
      ? await sharedFunction(context, name, draft)
      : (await appFunctions(context, app, draft)).find((each) => each.name === name);
  return foundFunction(found, name);
}

/** Finds each function that one run needs. */
export const finder =
  (context: Context, draft: boolean): Find =>
  async (name) =>
    findFunction(context, name, draft);

/** What a script or an app's function needs to run, by the names its source writes out. */
export async function functionsUsedBy(
  context: Context,
  source: string,
  { from, draft = false }: { readonly from?: string; readonly draft?: boolean } = {},
): Promise<Bundle> {
  return usedBundle(finder(context, draft), source, from);
}

/** The function itself with everything it uses. */
export async function bundleOf(context: Context, found: Found, draft = false): Promise<Bundle> {
  return wholeBundle(finder(context, draft), found);
}

/** What uses a function, with the app that holds it when it is an app's own function or a dataset. */
export interface User {
  readonly name: string;
  readonly app?: string;
}

/**
 * The published workspace functions, the apps' own files, and the apps with a dataset that uses this
 * one. It has every app, so say it to a person with functionUserNames (model-use-names.ts).
 */
export async function usersOf(
  { repoDir, weekStart }: Pick<Context, "repoDir" | "weekStart">,
  name: string,
): Promise<User[]> {
  const using = (found: readonly Found[]) =>
    found.filter(({ source }) => usesOf(source).includes(name)).map((each) => each.name);
  const ids = await readdir(join(repoDir, "apps")).catch(ifMissing<string[]>([]));
  const apps = await Promise.all(
    ids.map(async (app): Promise<User[]> => {
      const [own, checked] = await Promise.all([
        ownFunctions(repoDir, app),
        readApp(repoDir, app, weekStart),
      ]);
      const shows =
        checked?.ok === true &&
        functionDatasets(checked.app).some(([, dataset]) => dataset.function === name);
      return [...using(own), ...(shows ? [`the app ${app}`] : [])].map((each) => ({
        name: each,
        app,
      }));
    }),
  );
  return [
    ...using(await workspaceFunctions(repoDir)).map((each) => ({ name: each })),
    ...apps.flat(),
  ];
}

/** The app's functions as its files have them, whether or not it declares them. */
async function ownFunctions(repoDir: string, app: string): Promise<Found[]> {
  const folder = join(repoDir, "apps", app, FOLDER);
  const files = (await readdir(folder).catch(ifMissingFolder)).filter((file) =>
    file.endsWith(".py"),
  );
  return Promise.all(
    files.map(async (file) => ({
      name: `apps.${app}.${file.slice(0, -".py".length)}`,
      source: await readFile(join(folder, file), "utf8"),
    })),
  );
}

/** apps/ also holds files, which have no functions. */
function ifMissingFolder(error: unknown): string[] {
  if (error instanceof Error && "code" in error && error.code === "ENOTDIR") {
    return [];
  }
  return ifMissing<string[]>([])(error);
}
