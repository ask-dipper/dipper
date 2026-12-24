// Renaming a folder on the Apps page (concept/apps.md#folders). A folder is only the name its apps
// share, so a rename changes that name in every one of them, in one commit.
import { parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { applyRepoChanges, type FileChange } from "../repo/change.ts";
import { repoText } from "../repo/files.ts";
import { withWriteLock } from "../repo/lock.ts";
import { rewriteAppDrafts, withDrafts } from "./drafts/draft.ts";
import type { DraftBody } from "./drafts/schema.ts";
import { editYaml } from "./edit.ts";
import { appFile, listAppIds } from "./files.ts";
import { listSummaries } from "./summary.ts";

/** Whether two names are one folder: they are in any case. */
const same = (a: unknown, b: string): boolean =>
  typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/** The app file with its folder renamed, or as it was when it is in another folder or none. */
function renamed(text: string, from: string, to: string): string {
  const doc = parseDocument(text);
  return doc.errors.length === 0 && same(doc.get("folder"), from)
    ? editYaml(text, [{ key: "folder", value: to }])
    : text;
}

/** A never-published app's draft, whose own text says its folder. Others follow the app's file. */
function renamedDraft(draft: DraftBody, from: string, to: string): DraftBody {
  if (draft.base.hash !== null) {
    return draft;
  }
  const { base, custom } = draft;
  return {
    ...draft,
    base: { ...base, text: renamed(base.text, from, to) },
    ...(custom === undefined
      ? {}
      : { custom: { ...custom, appYaml: renamed(custom.appYaml, from, to) } }),
  };
}

async function changedFiles(context: Context, from: string, to: string): Promise<FileChange[]> {
  const changes = await Promise.all(
    (await listAppIds(context.repoDir)).map(async (id) => {
      const file = appFile(id);
      const before = await repoText(context.repoDir, file);
      const text = before === undefined ? undefined : renamed(before, from, to);
      return { file, before, text };
    }),
  );
  return changes.filter(({ before, text }) => before !== text);
}

/**
 * Renames the folder for everyone, and returns the apps in it that the person sees. It takes in the
 * apps they can't see or edit too, and says nothing of them: leaving those behind would split one
 * folder in two, and a folder's name decides nothing about an app.
 */
export async function renameFolder(context: Context, from: string, to: string): Promise<string[]> {
  if (from === to) {
    throw new CommandError("invalid_input", `The folder is already called ${to}.`);
  }
  const seen = await withDrafts(context, await listSummaries(context, false), false);
  const inside = seen.filter(({ folder }) => same(folder, from));
  if (inside.length === 0) {
    throw new CommandError(
      "not_found",
      `There is no folder ${from}. app.list says which there are.`,
    );
  }
  if (!same(from, to) && seen.some(({ folder }) => same(folder, to))) {
    throw new CommandError(
      "conflict",
      `There is already a folder ${to}. Pick another name, or move the apps into it with app.set.`,
    );
  }
  await withWriteLock(
    context.repoDir,
    async ({ gitRoot }) => {
      const changes = await changedFiles(context, from, to);
      if (changes.length > 0) {
        const message = `Rename the folder "${from}" to "${to}"`;
        await applyRepoChanges(context, changes, message, gitRoot, false);
      }
    },
    { signal: context.signal },
  );
  await rewriteAppDrafts(context, (draft) => renamedDraft(draft, from, to));
  return inside.map(({ id }) => id);
}
