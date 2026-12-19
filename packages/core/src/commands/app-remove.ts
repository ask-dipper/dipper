import { AppId } from "@dipper/contracts";
import Type from "typebox";
import { appFile, findApp } from "../apps/files.ts";
import { listAppRepoFiles } from "../apps/custom/files.ts";
import { consumers } from "../apps/workbook/links.ts";
import { mustEdit } from "../apps/permissions.ts";
import { withRepoChange } from "../change-repo.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { appsNamedIn, hubFile, listHubIds } from "../hubs/files.ts";
import { appRestrictions, appHomes, removeHomes } from "../notes/lifecycle.ts";
import { repoText } from "../repo/files.ts";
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
export const appRemove = defineCommand({
  name: "app.remove",
  description:
    "Deletes an editable app from Apps and commits the removal. Review once before confirming. Removes exclusive notes and keeps referenced notes with their original restrictions. A draft, a dependent hub or a linked spreadsheet blocks deletion. Use app.set to archive instead for a temporary change.",
  input: Type.Object({ app: AppId, confirm: Type.Literal(true) }, strict),
  output: Type.Object({ app: AppId }, strict),
  effects: "write",
  role: "editor",
  mcp: false,
  run: async ({ app: id }, ctx) =>
    withRepoChange(ctx, async (change) => {
      const app = await findApp(ctx, id);
      mustEdit(app, ctx.person);
      await checkUse(ctx, id);
      const rights = await appRestrictions(ctx, app);
      const primary = appFile(id);
      const extra =
        app.custom === undefined
          ? []
          : (await listAppRepoFiles(ctx.repoDir, id))
              .filter((file) => file !== primary)
              .map((file) => ({ file, text: undefined }));
      await change(primary, () => ({
        text: undefined,
        ...(extra.length === 0 ? {} : { also: extra }),
        message: `Remove app "${app.title}"`,
        result: undefined,
      }));
      removeHomes(ctx, appHomes(app), rights);
      if (app.custom !== undefined) {
        await ctx.customState?.clearApp(id);
      }
      return { result: { app: id } };
    }),
});
