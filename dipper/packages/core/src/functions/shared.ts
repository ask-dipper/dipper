// The functions everyone here shares: the ones Dipper ships, which are already in the sandbox's image,
// and the workspace's. And what a run needs: a function's source and the source of all it uses. An
// app's own functions are in apps/functions.ts, since apps are built on this.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "../command.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { changesServers, connectionsIn, readsCommands, serversIn, usesOf } from "./source.ts";
import { functionDrafts } from "./stored.ts";

const BUILT_IN = "builtins.";
const WORKSPACE = "workspace.";
export const FOLDER = "functions";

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

/**
 * A shared function of this name, or undefined. With draft, a draft the person may see comes first.
 */
export async function sharedFunction(
  context: Context,
  name: string,
  draft = false,
): Promise<Found | undefined> {
  const drafted =
    draft && name.startsWith(WORKSPACE) ? await functionDrafts.visible(context, name) : undefined;
  return drafted === undefined
    ? publishedFunction(context.repoDir, name)
    : { name, source: drafted.definition.source, draftVersion: drafted.version };
}

/** The published function of this name that everyone here shares, or undefined. */
export async function publishedFunction(repoDir: string, name: string): Promise<Found | undefined> {
  if (name.startsWith(BUILT_IN)) {
    return (await builtInFunctions()).find((each) => each.name === name);
  }
  const source = name.startsWith(WORKSPACE)
    ? await repoText(repoDir, functionFile(name))
    : undefined;
  return source === undefined ? undefined : { name, source };
}

/** The function, or the refusal when there is none of this name. */
export function foundFunction(found: Found | undefined, name: string): Found {
  if (found === undefined) {
    throw new CommandError(
      "not_found",
      `There is no function named ${name}. See them with function.list.`,
    );
  }
  return found;
}

/** Finds a function by name, or throws not_found. */
export type Find = (name: string) => Promise<Found>;

export const appOf = (name: string): string | undefined => /^apps\.([^.]+)\.[^.]+$/.exec(name)?.[1];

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
  /** The connections any of them reads outside APIs through (concept/connections.md). */
  readonly connections: readonly string[];
  /** The MCP servers any of them reads through (concept/mcp-servers.md#in-a-function). */
  readonly servers: readonly string[];
  /** Whether any of them asks one of those servers for a change. */
  readonly changesServers: boolean;
  /** Those that are drafts, which nobody has published. */
  readonly drafts: readonly string[];
}

/** What is gathered on the way: the sources, and which are drafts. */
interface Gathered {
  readonly sources: Record<string, string>;
  readonly drafts: string[];
}

function gathered({ sources, drafts }: Gathered): Bundle {
  const each = Object.values(sources);
  return {
    sources,
    reads: each.some(readsCommands),
    connections: [...new Set(each.flatMap(connectionsIn))],
    servers: [...new Set(each.flatMap(serversIn))],
    changesServers: each.some(changesServers),
    drafts,
  };
}

function add({ sources, drafts }: Gathered, { name, source, draftVersion }: Found): void {
  sources[name] = source;
  if (draftVersion !== undefined) {
    drafts.push(name);
  }
}

/** Everything these sources use, and what those use in turn. */
async function gather(
  find: Find,
  { source, from }: { readonly source: string; readonly from: readonly string[] },
  into: Gathered,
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
    const found = await find(name);
    if (!name.startsWith(BUILT_IN)) {
      add(into, found);
      await gather(find, { source: found.source, from: [...from, name] }, into);
    }
  }
}

/** Everything the source uses, by the names it writes out. `from` is the function it belongs to. */
export async function usedBundle(find: Find, source: string, from?: string): Promise<Bundle> {
  const into: Gathered = { sources: {}, drafts: [] };
  await gather(find, { source, from: from === undefined ? [] : [from] }, into);
  return gathered(into);
}

/** The function itself with everything it uses. */
export async function wholeBundle(find: Find, found: Found): Promise<Bundle> {
  const { name, source } = found;
  const into: Gathered = { sources: {}, drafts: [] };
  await gather(find, { source, from: [name] }, into);
  if (!name.startsWith(BUILT_IN)) {
    add(into, found);
  }
  return gathered(into);
}
