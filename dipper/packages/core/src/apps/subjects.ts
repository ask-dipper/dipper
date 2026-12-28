import { join } from "node:path";
import type { App } from "@dipper/contracts";
import type { ActivityTarget } from "../usage/activity.ts";
import { liveFiles } from "../repo/live-files.ts";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import type { FileChange } from "../repo/change.ts";
import { repoText, type RepoChange } from "../repo/files.ts";
import { newSubjectId, subjectIdOf, type SubjectEntry } from "../repo/subject.ts";
import type { StoredId } from "../repo/subject-check.ts";
import { listAppIds, readApp } from "./files.ts";
import { canSee } from "./permissions.ts";

// Identity belongs to the published folder, never to editable, copied or restored YAML.
export const subjectFile = (name: string): string => join("apps", name, "subject.id");
const newSubject = (name: string) => ({ file: subjectFile(name), text: `${newSubjectId()}\n` });

/** The ID file's text, or none when there is no file. One nobody can read is damaged, not missing,
 * and must not stop any other app. */
export async function storedId(repoDir: string, name: string): Promise<string | undefined> {
  try {
    const [entry] = await liveFiles(repoDir, [subjectFile(name)]);
    return entry?.text.trim();
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      return "";
    }
    throw error;
  }
}

/** Every published app's ID as its file holds it, for the repo check. */
export async function storedAppIds(repoDir: string): Promise<StoredId[]> {
  const names = await listAppIds(repoDir);
  const stored = await Promise.all(
    names.map(async (name) => ({
      kind: "app" as const,
      file: subjectFile(name),
      holder: "The app",
      value: await storedId(repoDir, name),
    })),
  );
  return stored.filter(({ value }) => value !== undefined);
}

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
        storedId(repoDir, name),
      ]);
      return {
        name,
        app: checked?.ok === true ? checked.app : undefined,
        stored: text,
        id: subjectIdOf(text),
      };
    }),
  );
}

/** Keep hidden and broken folders for ambiguity checks. Only return readable apps for naming. */
export async function appsWithSubjects(
  context: Context,
): Promise<{ entries: SubjectEntry[]; visible: App[] }> {
  const apps = await publishedApps(context);
  const visible: App[] = [];
  const entries = apps.map(({ name, app, id, stored }): SubjectEntry => {
    const allowed = app !== undefined && canSee(app, context.person);
    if (allowed) {
      visible.push(app);
    }
    return {
      name,
      id,
      ...(stored !== undefined && id === undefined && { damaged: true }),
      visible: allowed,
      ...(app?.archived !== undefined && { archived: true }),
      ...(app?.analysis === true
        ? { kind: "analysis", revision: hashOf(JSON.stringify(app)) }
        : { kind: "app" }),
    };
  });
  return { entries, visible };
}

export async function appSubjects(context: Context): Promise<SubjectEntry[]> {
  return (await appsWithSubjects(context)).entries;
}

/** The command already opened this app for the caller. Check only identity files for
 * copies, not the contents of every other app. Nothing here can fail the original read. */
export async function openedId(repoDir: string, name: string): Promise<string | undefined> {
  const id = subjectIdOf(await storedId(repoDir, name));
  if (id === undefined) {
    return undefined;
  }
  const names = await listAppIds(repoDir);
  const ids = await Promise.all(names.map(async (each) => storedId(repoDir, each)));
  const holders = names.filter((_, at) => ids[at] === id);
  return holders.length === 1 && holders[0] === name ? id : undefined;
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
  return apps.flatMap(({ name, app, stored }) =>
    app !== undefined && stored === undefined ? [newSubject(name)] : [],
  );
}
