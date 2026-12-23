import { AppId } from "@dipper/contracts";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import Type from "typebox";
import { appFile, findApp } from "../apps/files.ts";
import { listAppRepoFiles } from "../apps/custom/files.ts";
import { consumers } from "../apps/workbook/links.ts";
import { mustEdit } from "../apps/permissions.ts";
import { withRepoChange } from "../change-repo.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appsNamedIn, hubFile, listHubIds } from "../hubs/files.ts";
import { repoText } from "../repo/files.ts";
import { git } from "../repo/git.ts";
import { strict } from "../strict.ts";

async function checkUse(ctx: Context, id: string): Promise<void> {
  if ((await ctx.drafts?.get(id))?.draft !== undefined) {
    throw new CommandError(
      "conflict",
      "Publish or discard this app’s draft before deleting the app.",
    );
  }
  if ((await consumers(ctx, id)).size > 0) {
    throw new CommandError(
      "conflict",
      "A spreadsheet still uses a named range from this app. Remove its link first.",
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

/** The app's files a commit can remove: all of them, or in a git repo the ones Git tracks. */
async function committedFiles(repoDir: string, id: string, gitRoot: boolean): Promise<string[]> {
  const files = await listAppRepoFiles(repoDir, id);
  if (!gitRoot) {
    return files;
  }
  const folder = dirname(appFile(id));
  const tracked = (await git(repoDir, ["ls-files", "-z", "--", folder])).split("\0");
  return files.filter((file) => tracked.includes(file));
}

export const appRemove = defineCommand({
  name: "app.remove",
  description:
    "Deletes an editable app from Apps and commits the removal. Review once before confirming. A draft, a dependent hub or a linked spreadsheet blocks deletion. Use app.set to archive instead for a temporary change.",
  input: Type.Object({ app: AppId, confirm: Type.Literal(true) }, strict),
  output: Type.Object({ app: AppId }, strict),
  effects: "write",
  role: "editor",
  mcp: false,
  run: async ({ app: id }, ctx) =>
    withRepoChange(ctx, async (change, { gitRoot }) => {
      const app = await findApp(ctx, id);
      mustEdit(app, ctx.person);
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
      if (app.custom !== undefined) {
        await ctx.customState?.clearApp(id);
      }
      return { result: { app: id } };
    }),
});
