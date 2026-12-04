// What the Apps page shows for each app (concept/interface.md#apps-page): its settings, when it
// last changed and by whom, and what the person may do with it.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { hasRole } from "../access/access.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appFile, visibleApps } from "./files.ts";
import { isGitRoot, type CommitSpan } from "../repo/git.ts";
import { keptSpans } from "../repo/spans.ts";
import { lookOf } from "./look.ts";
import { appCan, type Shared } from "./permissions.ts";
import type { App, AppSummary } from "./schema.ts";
import { placedComponents } from "./tree.ts";

/**
 * The first and last commits of the files under a path in the client repo, read in one go, or
 * undefined where the client repo isn't its own git repo.
 */
export type Spans = ReadonlyMap<string, CommitSpan> | undefined;

/** The spans of the files in the client repo's folder for apps or hubs. */
export async function spansOf(repoDir: string, folder: "apps" | "hubs"): Promise<Spans> {
  return (await isGitRoot(repoDir)) ? keptSpans(repoDir, folder) : undefined;
}

/**
 * When the app's or hub's file was made and last changed: its first commit, and its last commit
 * and who made it, where the client repo is its own git repo. Elsewhere, and for a file never
 * committed, the times on the file, with no name.
 */
export async function fileTimes(
  repoDir: string,
  file: string,
  spans: Spans,
): Promise<Pick<AppSummary, "createdAt" | "updatedAt" | "updatedBy">> {
  const span = spans?.get(file);
  if (span !== undefined) {
    return { createdAt: span.since, updatedAt: span.at, updatedBy: span.by };
  }
  const { birthtime, birthtimeMs, mtime, mtimeMs } = await stat(join(repoDir, file));
  // Some file systems keep no time of birth, or one later than the last change after a copy.
  const born = birthtimeMs > 0 && birthtimeMs <= mtimeMs ? birthtime : mtime;
  return { createdAt: born.toISOString(), updatedAt: mtime.toISOString() };
}

/** The settings every summary of an app or a hub starts with. */
function settingsSummary(
  item: Shared & Pick<App, "id" | "title" | "description" | "icon" | "color">,
): Pick<
  AppSummary,
  | "id"
  | "title"
  | "description"
  | "icon"
  | "color"
  | "visibility"
  | "groups"
  | "owner"
  | "locked"
  | "archived"
> {
  const { id, title, description, owner, archived, access } = item;
  return {
    id,
    title,
    ...(description === undefined ? {} : { description }),
    ...lookOf(item),
    visibility: access?.visibility ?? "restricted",
    groups: access?.groups ?? [],
    ...(owner === undefined ? {} : { owner }),
    locked: item.locked ?? false,
    ...(archived === undefined ? {} : { archived }),
  };
}

async function summaryOf(context: Context, app: App, spans: Spans): Promise<AppSummary> {
  return {
    ...settingsSummary(app),
    components: placedComponents(app).flatMap(({ component }) => component.title ?? []),
    ...(await fileTimes(context.repoDir, appFile(app.id), spans)),
    can: appCan(app, context.person),
  };
}

/** One app's summary, as a change to its settings returns it. */
export async function summarize(context: Context, app: App): Promise<AppSummary> {
  return summaryOf(context, app, await spansOf(context.repoDir, "apps"));
}

/**
 * The apps the person can see, without the archived ones. Or only the archived ones, which editors
 * see under Archived on the Apps page.
 */
export async function listSummaries(context: Context, archived: boolean): Promise<AppSummary[]> {
  return summariesOf(context, archived, { noun: "apps", visible: visibleApps, summaryOf });
}

/** How to list one kind of thing, apps or hubs, for the Apps page. */
interface Listed<T extends Shared, S> {
  /** Its plural name, "apps" or "hubs", which is also the client repo's folder for their files. */
  readonly noun: "apps" | "hubs";
  readonly visible: (context: Context) => Promise<T[]>;
  readonly summaryOf: (context: Context, item: T, spans: Spans) => Promise<S>;
}

/** The live ones the person can see, or only the archived ones, which only editors see. */
async function summariesOf<T extends Shared, S>(
  context: Context,
  archived: boolean,
  { noun, visible, summaryOf: summary }: Listed<T, S>,
): Promise<S[]> {
  if (archived && !hasRole(context.person, "editor")) {
    throw new CommandError("forbidden", `Only editors see archived ${noun}.`);
  }
  // One read of the history for every file, not one git process for each.
  const [items, spans] = await Promise.all([visible(context), spansOf(context.repoDir, noun)]);
  return Promise.all(
    items
      .filter((item) => (item.archived !== undefined) === archived)
      .map(async (item) => summary(context, item, spans)),
  );
}
