import { join } from "node:path";
import type { App } from "@dipper/contracts";
import type { ActivityTarget } from "../usage/activity.ts";
import { liveFiles } from "../repo/live-files.ts";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import type { FileChange } from "../repo/change.ts";
import { repoText, type RepoChange } from "../repo/files.ts";
import { newSubjectId, subjectIdOf, type SubjectEntry } from "../repo/subject.ts";
import { listAppIds, readApp } from "./files.ts";
import { canSee } from "./permissions.ts";

// Identity belongs to the published folder, never to editable, copied or restored YAML.
export const subjectFile = (name: string): string => join("apps", name, "subject.id");
const newSubject = (name: string) => ({ file: subjectFile(name), text: `${newSubjectId()}\n` });

/** Under the publish lock. Replace even a leftover ID if there was no published app. */
export async function firstPublication(
  context: Context,
  name: string,
  published: string | undefined,
): Promise<FileChange[]> {
  if (published !== undefined) {
    return [];
  }
  const change = newSubject(name);
  return [{ ...change, before: await repoText(context.repoDir, change.file) }];
}

async function publishedApps({ repoDir, weekStart }: Context) {
  const names = await listAppIds(repoDir);
  return Promise.all(
    names.map(async (name) => {
      const [checked, text] = await Promise.all([
        readApp(repoDir, name, weekStart),
        repoText(repoDir, subjectFile(name)),
      ]);
      return {
        name,
        app: checked?.ok === true ? checked.app : undefined,
        id: subjectIdOf(text?.trim()),
      };
    }),
  );
}

/** Keep even unreadable folders in the shared app/analysis identity namespace. */
export async function appSubjects(context: Context): Promise<SubjectEntry[]> {
  const apps = await publishedApps(context);
  return apps.map(({ name, app, id }) => ({
    name,
    id,
    visible: app !== undefined && canSee(app, context.person),
    ...(app?.archived !== undefined && { archived: true }),
    ...(app?.analysis === true
      ? { kind: "analysis", revision: hashOf(JSON.stringify(app)) }
      : { kind: "app" }),
  }));
}

/** The command already opened this app for the caller. Check only identity files for
 * copies, not the contents of every other app. Nothing here can fail the original read. */
export async function openedId(repoDir: string, name: string): Promise<string | undefined> {
  const file = subjectFile(name);
  const id = subjectIdOf((await repoText(repoDir, file))?.trim());
  if (id === undefined) {
    return undefined;
  }
  const paths = (await listAppIds(repoDir)).map(subjectFile);
  const files = await liveFiles(repoDir, paths);
  const matches = files.filter((entry) => entry.text.trim() === id);
  return matches.length === 1 && matches[0]?.file === file ? id : undefined;
}

export async function linkOpenedApp(
  context: Context,
  app: App,
  variant?: ActivityTarget["variant"],
): Promise<void> {
  if (context.activityTarget === undefined) {
    return;
  }
  // An unpublished draft may share its slug with an unrelated published definition.
  if (variant === "draft" || variant === "draftStep") {
    context.activityTarget({ variant });
    return;
  }
  const id = await openedId(context.repoDir, app.id).catch(() => undefined);
  const kind = app.analysis === true ? "analysis" : "app";
  context.activityTarget({
    subject: id === undefined ? undefined : { kind, id },
    revision: id !== undefined && app.analysis === true ? hashOf(JSON.stringify(app)) : undefined,
    variant,
  });
}

export async function prepareAppSubjects(context: Context): Promise<RepoChange[]> {
  const apps = await publishedApps(context);
  return apps.flatMap(({ name, app, id }) =>
    app !== undefined && id === undefined ? [newSubject(name)] : [],
  );
}
