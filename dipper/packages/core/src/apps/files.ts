// App files in the client repo: apps/<id>/app.yaml.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { workbookDocument } from "./workbook/file.ts";
import type { Context } from "../command.ts";
import type { Weekday } from "../dates/calendar.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { parsedFiles } from "../repo/parsed-files.ts";
import { checkApp, type Checked } from "./check.ts";
import { canSee } from "./permissions.ts";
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
  return (await readSource(repoDir, id, weekStart)).checked;
}

async function readSource(repoDir: string, id: string, weekStart: Weekday) {
  const text = await repoText(repoDir, appFile(id));
  const checked =
    text === undefined
      ? undefined
      : checkedApps([repoDir, id, weekStart], text, () => checkedFile(id, text, weekStart));
  return { text, checked };
}

/** Check the YAML, the app it defines, and its place in the repo together. */
export function checkedFile(id: string, text: string, weekStart: Weekday): Checked {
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

type AppSelection = "active" | "archived" | "all";

interface Listing {
  readonly only?: ReadonlySet<string> | undefined;
  readonly selection?: AppSelection;
}

/** The same apps appear in lists, searches and hub tabs. Only explicit requests include archives. */
export function listedApp(
  context: Context,
  checked: Checked | undefined,
  selection: AppSelection = "active",
): App | undefined {
  if (checked?.ok !== true) {
    return undefined;
  }
  const { app } = checked;
  const status = app.archived === undefined ? "active" : "archived";
  if (selection !== "all" && selection !== status) {
    return undefined;
  }
  return canSee(app, context.person) ? app : undefined;
}

/** The authorized app and the exact YAML that passed its checks. */
export interface VisibleAppFile {
  readonly app: App;
  readonly text: string;
}

export async function visibleAppFiles(
  context: Context,
  { only, selection }: Listing = {},
): Promise<VisibleAppFile[]> {
  const ids = await listAppIds(context.repoDir, only);
  const files = await Promise.all(
    ids.map(async (id) => {
      const { checked, text } = await readSource(context.repoDir, id, context.weekStart);
      const app = listedApp(context, checked, selection);
      return app !== undefined && text !== undefined ? { app, text } : undefined;
    }),
  );
  return files.filter((file) => file !== undefined);
}

/** Active apps the person can see, unless another selection is requested. */
export async function visibleApps(context: Context, listing?: Listing): Promise<App[]> {
  return (await visibleAppFiles(context, listing)).map(({ app }) => app);
}

/** The apps the person can find by searching. */
export async function listApps(context: Context, only?: ReadonlySet<string>): Promise<FoundApp[]> {
  const apps = await visibleApps(context, { only });
  return apps.map(({ id, title, description }) =>
    description === undefined ? { id, title } : { id, title, description },
  );
}

/**
 * Authorize the exact text a caller will work from. A draft may supply the app when
 * there's no published file, never when one is hidden or fails its checks.
 */
export async function openAppFile(
  context: Context,
  id: string,
  {
    allowArchived,
    unpublished,
  }: {
    readonly allowArchived: boolean;
    readonly unpublished?: () => App | undefined;
  },
): Promise<{ app: App; text: string | undefined }> {
  const { text, checked } = await readSource(context.repoDir, id, context.weekStart);
  const app = checked === undefined ? unpublished?.() : checked.ok ? checked.app : undefined;
  if (app === undefined || !canSee(app, context.person)) {
    throw new CommandError("not_found", `There is no app ${id}.`);
  }
  if (text !== undefined && !allowArchived && app.archived !== undefined) {
    throw new CommandError("archived", `The app ${id} was archived by ${app.archived.by}.`);
  }
  return { app, text };
}

/** Finds an app for the person, archived or not. */
export async function findApp(context: Context, id: string): Promise<App> {
  return (await openAppFile(context, id, { allowArchived: true })).app;
}

/** Opens an app for the person, to show it or change it. */
export async function openApp(context: Context, id: string): Promise<App> {
  return (await openAppFile(context, id, { allowArchived: false })).app;
}

async function isFile(path: string): Promise<boolean> {
  const info = await stat(path).catch(ifMissing(undefined));
  return info?.isFile() ?? false;
}
