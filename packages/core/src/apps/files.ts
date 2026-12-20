// App files in the client repo: apps/<id>/app.yaml.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { workbookDocument } from "./workbook/file.ts";
import type { Context } from "../command.ts";
import type { Weekday } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { ifMissing, repoText } from "../repo/files.ts";
import { parsedFiles } from "../repo/parsed-files.ts";
import { checkApp, type Checked } from "./check.ts";
import { canSee, type Shared } from "./permissions.ts";
import type { App, FoundApp } from "@dipper/contracts";

/** The app file's path in the client repo, such as apps/weekly-sales/app.yaml. */
export function appFile(id: string): string {
  return join("apps", id, "app.yaml");
}

/** The folders under apps/ that hold an app.yaml. Narrow the directory entries before any file checks. */
export async function listAppIds(repoDir: string, only?: ReadonlySet<string>): Promise<string[]> {
  if (only?.size === 0) {
    return [];
  }
  const entries = await readdir(join(repoDir, "apps"), { withFileTypes: true }).catch(
    ifMissing([]),
  );
  const ids = entries
    .filter((entry) => entry.isDirectory() && (only === undefined || only.has(entry.name)))
    .map((entry) => entry.name);
  const present = await Promise.all(ids.map(async (id) => isFile(join(repoDir, appFile(id)))));
  return ids.filter((_, i) => present[i] === true).toSorted();
}

const checkedApps = parsedFiles<Checked>((checked) => checked.ok);

/** Reads and checks an app file. Undefined when the app doesn't exist. */
export async function readApp(
  repoDir: string,
  id: string,
  weekStart: Weekday,
): Promise<Checked | undefined> {
  const text = await repoText(repoDir, appFile(id));
  if (text === undefined) {
    return undefined;
  }
  return checkedApps([repoDir, id, weekStart], text, () => checkedFile(id, text, weekStart));
}

function checkedFile(id: string, text: string, weekStart: Weekday): Checked {
  const document = workbookDocument(text);
  if (document.errors.length > 0) {
    return { ok: false, problems: document.errors.map((error) => error.message) };
  }
  const checked = checkApp(document.toJS(), weekStart);
  if (!checked.ok) {
    return checked;
  }
  const problems = folderProblems(id, checked.app);
  return problems.length === 0 ? checked : { ok: false, problems };
}

/** What's wrong with the app in the folder named id: its id has to match the folder. */
export function folderProblems(id: string, app: App): string[] {
  return app.id === id ? [] : [`The app's id is ${app.id}, but its folder is ${id}.`];
}

/** The apps the person can find by searching: the ones they see that aren't archived. */
export async function listApps(context: Context, only?: ReadonlySet<string>): Promise<FoundApp[]> {
  const apps = await visibleApps(context, only);
  return apps
    .filter((app) => app.archived === undefined)
    .map(({ id, title, description }) =>
      description === undefined ? { id, title } : { id, title, description },
    );
}

/** How a person reaches one kind of thing, apps or hubs. */
interface Lookups<T> {
  /** The ones the person can see, archived ones too. Ones with problems are left out until they pass. */
  readonly visible: (context: Context, only?: ReadonlySet<string>) => Promise<T[]>;
  /**
   * Finds one for the person, archived or not. A missing one, one hidden from the person, and one
   * with problems get the same answer, so hidden ones can't be found by guessing. `dipper
   * validate` lists the problems.
   */
  readonly find: (context: Context, id: string) => Promise<T>;
  /**
   * Opens one for the person, to show it or change it. An archived one answers `archived`, but
   * only to someone who could see it: to anyone else it is missing, like any hidden one.
   */
  readonly open: (context: Context, id: string) => Promise<T>;
}

/** Reaches one kind of thing, by the ids in the repo and each one's file as it checks. */
function lookups<T extends Shared>(
  noun: string,
  listIds: (repoDir: string, only?: ReadonlySet<string>) => Promise<string[]>,
  read: (context: Context, id: string) => Promise<T | undefined>,
): Lookups<T> {
  const find = async (context: Context, id: string): Promise<T> => {
    const item = await read(context, id);
    if (item === undefined || !canSee(item, context.person)) {
      throw new CommandError("not_found", `There is no ${noun} ${id}.`);
    }
    return item;
  };
  return {
    visible: async (context, only) => {
      const seen = (await listIds(context.repoDir, only)).map(async (id) =>
        read(context, id).then((item): T[] =>
          item !== undefined && canSee(item, context.person) ? [item] : [],
        ),
      );
      return (await Promise.all(seen)).flat();
    },
    find,
    open: async (context, id) => {
      const item = await find(context, id);
      if (item.archived !== undefined) {
        throw new CommandError(
          "archived",
          `The ${noun} ${id} was archived by ${item.archived.by}.`,
        );
      }
      return item;
    },
  };
}

const apps = lookups("app", listAppIds, async (context, id) => {
  const checked = await readApp(context.repoDir, id, context.weekStart);
  return checked?.ok === true ? checked.app : undefined;
});

export const { visible: visibleApps, find: findApp, open: openApp } = apps;

async function isFile(path: string): Promise<boolean> {
  const info = await stat(path).catch(ifMissing(undefined));
  return info?.isFile() ?? false;
}
