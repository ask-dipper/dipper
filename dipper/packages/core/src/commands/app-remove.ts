import { AppId, kindOf, type App } from "@dipper/contracts";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import Type from "typebox";
import { hasCapabilities } from "../apps/capabilities.ts";
import { appFile, findApp } from "../apps/files.ts";
import { listAppRepoFiles } from "../apps/custom/files.ts";
import { onlyADraft } from "../apps/drafts/summary.ts";
import { mustEdit } from "../apps/permissions.ts";
import { withRepoChange } from "../model/change-repo.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appsNamedIn, hubFile, listHubIds } from "../hubs/files.ts";
import { repoText } from "../repo/files.ts";
import { git, neverCommitted } from "../repo/git.ts";
import { strict } from "../strict.ts";

/** The published app to delete. One that is only a draft goes with draft.discard instead. */
async function appToRemove(ctx: Context, id: string): Promise<App> {
  try {
    return await findApp(ctx, id);
  } catch (error) {
    if ((await onlyADraft(ctx, id)) === undefined) {
      throw error;
    }
    throw new CommandError(
      "not_found",
      `App ${id} was never published and exists only as a draft. Delete the draft with draft.discard ${JSON.stringify({ kind: "app", name: id })}.`,
    );
  }
}

async function checkUse(ctx: Context, id: string): Promise<void> {
  if ((await ctx.drafts?.get(id))?.draft !== undefined) {
    throw new CommandError(
      "conflict",
      "Publish or discard this app’s draft before deleting the app.",
    );
  }
  for (const hub of await listHubIds(ctx.repoDir)) {
    const text = await repoText(ctx.repoDir, hubFile(hub));
    if (text !== undefined && appsNamedIn(text)?.includes(id) !== false) {
      throw new CommandError(
        "conflict",
        "A hub may still use this app. Check its tabs before deleting the app.",
      );
    }
  }
}

/**
 * What an app's own code stores, its tables' rows and each person's preferences, and what a notebook's
 * steps returned (apps/analysis/kept.ts), and a slide deck's comments, pictures and frozen numbers
 * (apps/slides-store.ts). What the app declares now doesn't say what an earlier
 * version of it stored.
 */
const keepsRows = (app: App): boolean =>
  ["custom", "notebook", "slides"].includes(kindOf(app)) || hasCapabilities(app);

/**
 * Those rows live in the database, not the repo. So the app can't go while they can't be reached:
 * a later app with its ID would find them.
 */
function mustReachRows(ctx: Context, app: App): void {
  if (keepsRows(app) && ctx.customState === undefined) {
    throw new CommandError(
      "not_set_up",
      `${app.title} may have rows or preferences in Dipper's database, which this process can't reach, so they would stay behind. Delete the app where the database is connected.`,
    );
  }
}

/** Clears the rows the app kept, or says why they stay. The app's files are already gone. */
async function clearRows(ctx: Context, { id }: App): Promise<{ rowsLeft?: string }> {
  try {
    await ctx.customState?.clearApp(id);
    return {};
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      rowsLeft: `The app is deleted, but the rows and preferences it kept are still in Dipper's database: ${reason}`,
    };
  }
}

/**
 * The app's files the commit removes: all of them, or in a git repo the ones Git tracks. An app
 * that was never committed has the rest too, past any Git ignores, so Git gets them before they go.
 */
async function committedFiles(repoDir: string, id: string, gitRoot: boolean): Promise<string[]> {
  const files = await listAppRepoFiles(repoDir, id);
  if (!gitRoot) {
    return files;
  }
  const primary = appFile(id);
  const isNew = (await neverCommitted(repoDir, [primary])).length > 0;
  const which = isNew ? ["--cached", "--others", "--exclude-standard"] : ["--cached"];
  const known = await git(repoDir, ["ls-files", "-z", ...which, "--", dirname(primary)]);
  const names = new Set(known.split("\0"));
  return files.filter((file) => names.has(file));
}

export const appRemove = defineCommand({
  name: "app.remove",
  description:
    "Deletes an editable app from Apps and commits the removal. Review once before confirming. A draft or a dependent hub blocks deletion. The rows a custom app, a custom card, a notebook or a slide deck stored go with it, so it is refused where Dipper can't reach them, and rowsLeft says when they couldn't be cleared. A replacement with the same name won't inherit this app's links. Use app.set to archive instead for a temporary change.",
  input: Type.Object({ app: AppId, confirm: Type.Literal(true) }, strict),
  output: Type.Object(
    {
      app: AppId,
      rowsLeft: Type.Optional(
        Type.String({ description: "Set when the rows the app stored couldn't be cleared." }),
      ),
    },
    strict,
  ),
  effects: "write",
  role: "editor",
  mcp: false,
  run: async ({ app: id }, ctx) =>
    withRepoChange(ctx, async (change, { gitRoot }) => {
      const app = await appToRemove(ctx, id);
      mustEdit(app, ctx.person);
      mustReachRows(ctx, app);
      await checkUse(ctx, id);
      const primary = appFile(id);
      const extra = (await committedFiles(ctx.repoDir, id, gitRoot))
        .filter((file) => file !== primary)
        .map((file) => ({ file, text: undefined }));
      await change(primary, () => ({
        text: undefined,
        also: extra,
        message: `Remove app "${app.title}"`,
        result: undefined,
      }));
      // Files Git never tracked, such as .DS_Store, would otherwise wait for the next app of this name.
      await rm(join(ctx.repoDir, dirname(primary)), { recursive: true, force: true });
      const rows = await clearRows(ctx, app);
      return { result: { app: id, ...rows } };
    }),
});
