// Finds functions by name, and gathers what a run needs: its source and the source of every
// workspace or app function it uses. The ones Dipper ships are already in the sandbox's image.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readCustomPackage } from "../apps/custom/draft.ts";
import type { Context } from "../command.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { readsCommands, usesOf } from "./source.ts";
import { visibleDraft } from "./stored.ts";

const BUILT_IN = "builtins.";
const WORKSPACE = "workspace.";
const FOLDER = "functions";

/** The Python package the sandbox's image installs, which holds the built-in functions. */
const SHIPPED = fileURLToPath(
  new URL("../../../data-core/src/dipper_data_core/functions/", import.meta.url),
);

export interface Found {
  readonly name: string;
  readonly source: string;
  /** Set when this is a draft, not the published function. */
  readonly draftVersion?: number;
}

/** The workspace function's file in the client repo. */
export const functionFile = (name: string): string =>
  `${FOLDER}/${name.slice(WORKSPACE.length)}.py`;

let shipped: Promise<readonly Found[]> | undefined;

/** The functions Dipper ships, by name. Read once, since they change only with Dipper. */
export async function builtInFunctions(): Promise<readonly Found[]> {
  shipped ??= readShipped();
  return shipped;
}

async function readShipped(): Promise<Found[]> {
  const groups = (await readdir(SHIPPED, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && !entry.name.startsWith("_"),
  );
  const found = await Promise.all(
    groups.map(async (group) => {
      const folder = join(SHIPPED, group.name);
      const entries = await readdir(folder, { withFileTypes: true });
      return Promise.all(
        entries
          .filter(({ name }) => !name.startsWith("_"))
          .map(async (entry) => ({
            name: `${BUILT_IN}${group.name}.${entry.name.replace(/\.py$/, "")}`,
            // A name pytest would take for a test is a folder with the source in it.
            source: await readFile(
              join(folder, entry.name, ...(entry.isDirectory() ? ["__init__.py"] : [])),
              "utf8",
            ),
          })),
      );
    }),
  );
  return found.flat().toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The workspace's published functions, by name. */
export async function workspaceFunctions(repoDir: string): Promise<Found[]> {
  const files = await readdir(join(repoDir, FOLDER)).catch(ifMissing<string[]>([]));
  const named = files.filter((file) => /^[a-z][a-z0-9_]{0,63}\.py$/.test(file)).toSorted();
  return Promise.all(
    named.map(async (file) => ({
      name: `${WORKSPACE}${file.slice(0, -".py".length)}`,
      source: await readFile(join(repoDir, FOLDER, file), "utf8"),
    })),
  );
}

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
  const found = await lookUp(context, name, draft);
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no function named ${name}. See them with function.list.`,
    );
  }
  return found;
}

async function lookUp(context: Context, name: string, draft: boolean): Promise<Found | undefined> {
  if (name.startsWith(BUILT_IN)) {
    return (await builtInFunctions()).find((each) => each.name === name);
  }
  if (name.startsWith(WORKSPACE)) {
    const drafted = draft ? await visibleDraft(context, name) : undefined;
    if (drafted !== undefined) {
      return { name, source: drafted.definition.source, draftVersion: drafted.version };
    }
    const source = await repoText(context.repoDir, functionFile(name));
    return source === undefined ? undefined : { name, source };
  }
  const app = appOf(name);
  return app === undefined
    ? undefined
    : (await appFunctions(context, app, draft)).find((each) => each.name === name);
}

const appOf = (name: string): string | undefined => /^apps\.([^.]+)\.[^.]+$/.exec(name)?.[1];

/** Why one function can't use another: what everyone shares can't rest on one app's own code. */
function refuseUse(from: string, name: string): void {
  const app = appOf(name);
  if (app !== undefined && app !== appOf(from)) {
    throw new CommandError(
      "invalid_input",
      `${from} can't use ${name}, which is private to the ${app} app. Save it for everyone with function.draft first.`,
    );
  }
}

/** What a run sends along: the source of each function it uses, by name. */
export interface Bundle {
  readonly sources: Readonly<Record<string, string>>;
  /** Whether any of them reads through commands. */
  readonly reads: boolean;
}

/** Everything these sources use, and what those use in turn. */
async function gather(
  context: Context,
  { source, from, draft }: { source: string; from: readonly string[]; draft: boolean },
  sources: Record<string, string>,
): Promise<void> {
  const here = from.at(-1);
  for (const name of usesOf(source)) {
    if (from.includes(name)) {
      throw new CommandError(
        "invalid_input",
        `These functions use each other in a circle: ${[...from, name].join(", ")}.`,
      );
    }
    if (here !== undefined) {
      refuseUse(here, name);
    }
    const found = await findFunction(context, name, draft);
    if (!name.startsWith(BUILT_IN)) {
      sources[name] = found.source;
      await gather(context, { source: found.source, from: [...from, name], draft }, sources);
    }
  }
}

/** What a script or an app's function needs to run, by the names its source writes out. */
export async function functionsUsedBy(
  context: Context,
  source: string,
  { from, draft = false }: { readonly from?: string; readonly draft?: boolean } = {},
): Promise<Bundle> {
  const sources: Record<string, string> = {};
  await gather(context, { source, from: from === undefined ? [] : [from], draft }, sources);
  return { sources, reads: Object.values(sources).some(readsCommands) };
}

/** The function itself with everything it uses. */
export async function bundleOf(context: Context, found: Found, draft = false): Promise<Bundle> {
  const { name, source } = found;
  const used = await functionsUsedBy(context, source, { from: name, draft });
  return name.startsWith(BUILT_IN)
    ? used
    : {
        sources: { ...used.sources, [name]: source },
        reads: used.reads || readsCommands(source),
      };
}

/** A published function that uses another, with the app that holds it when it is an app's own. */
export interface User {
  readonly name: string;
  readonly app?: string;
}

/**
 * The published workspace functions, and the apps' own files, that use this one. It has every app,
 * so say it to a person with functionUserNames (model-use-names.ts).
 */
export async function usersOf(repoDir: string, name: string): Promise<User[]> {
  const apps = await readdir(join(repoDir, "apps")).catch(ifMissing<string[]>([]));
  const own = await Promise.all(
    apps.map(async (app) => {
      const folder = join(repoDir, "apps", app, FOLDER);
      const files = (await readdir(folder).catch(ifMissingFolder)).filter((file) =>
        file.endsWith(".py"),
      );
      return Promise.all(
        files.map(async (file) => ({
          name: `apps.${app}.${file.slice(0, -".py".length)}`,
          app,
          source: await readFile(join(folder, file), "utf8"),
        })),
      );
    }),
  );
  return [...(await workspaceFunctions(repoDir)), ...own.flat()]
    .filter(({ source }) => usesOf(source).includes(name))
    .map(({ source: _source, ...user }) => user);
}

/** apps/ also holds files, which have no functions. */
function ifMissingFolder(error: unknown): string[] {
  if (error instanceof Error && "code" in error && error.code === "ENOTDIR") {
    return [];
  }
  return ifMissing<string[]>([])(error);
}
