// What the Apps page shows for each app (concept/interface.md#apps-page): its settings, when it
// last changed and by whom, and what the person may do with it.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { hasRole, type Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appFile, visibleApps } from "./files.ts";
import { keptSpans, type Spans } from "../repo/spans.ts";
import { folderOf, lookOf, type App, type AppSummary } from "@dipper/contracts";
import { appCan } from "./permissions.ts";
import { placedComponents } from "./tree.ts";

type AppTimes = Pick<AppSummary, "createdAt" | "updatedAt" | "updatedBy">;

/**
 * When the app's or hub's file was made and last changed: its first commit, and its last commit
 * and who made it, where the client repo is its own git repo. Elsewhere, and for a file never
 * committed, the times on the file, with no name.
 */
export async function fileTimes(repoDir: string, file: string, spans: Spans): Promise<AppTimes> {
  const span = spans.get(file);
  if (span !== undefined) {
    return { createdAt: span.since, updatedAt: span.at, updatedBy: span.by };
  }
  const { birthtime, birthtimeMs, mtime, mtimeMs } = await stat(join(repoDir, file));
  // Some file systems keep no time of birth, or one later than the last change after a copy.
  const born = birthtimeMs > 0 && birthtimeMs <= mtimeMs ? birthtime : mtime;
  return { createdAt: born.toISOString(), updatedAt: mtime.toISOString() };
}

function settingsOf(app: App) {
  const { id, title, description, owner, archived, access } = app;
  return {
    id,
    title,
    ...(description === undefined ? {} : { description }),
    ...lookOf(app),
    ...folderOf(app),
    visibility: access?.visibility ?? "restricted",
    groups: access?.groups ?? [],
    ...(owner === undefined ? {} : { owner }),
    locked: app.locked ?? false,
    ...(archived === undefined ? {} : { archived }),
  };
}

/** The same details for the Apps page, with dates from the draft or the published file. */
export function appSummary(app: App, person: Person, times: AppTimes): AppSummary {
  return {
    ...settingsOf(app),
    ...(app.workbook === undefined ? {} : { workbookRevision: app.workbook.revision }),
    ...(app.custom === undefined ? {} : { customRuntime: app.custom.runtime }),
    components: placedComponents(app).flatMap(({ component }) => component.title ?? []),
    datasets: Object.keys(app.datasets ?? {}).toSorted(),
    ...times,
    can: appCan(app, person),
  };
}

/** A published app's summary. When listing several, read the history once for all of them. */
export async function summarize(context: Context, app: App, spans?: Spans): Promise<AppSummary> {
  const history = spans ?? (await keptSpans(context.repoDir, "apps"));
  const times = await fileTimes(context.repoDir, appFile(app.id), history);
  return appSummary(app, context.person, times);
}

/**
 * The apps the person can see, without the archived ones. Or only the archived ones, which editors
 * see under Archived on the Apps page.
 */
export async function publishedSummaries(
  context: Context,
  archived: boolean,
): Promise<AppSummary[]> {
  if (archived && !hasRole(context.person, "editor")) {
    throw new CommandError("forbidden", "Only editors see archived apps.");
  }
  const [apps, spans] = await Promise.all([
    visibleApps(context),
    keptSpans(context.repoDir, "apps"),
  ]);
  return Promise.all(
    apps
      .filter((app) => (app.archived !== undefined) === archived)
      .map(async (app) => summarize(context, app, spans)),
  );
}
