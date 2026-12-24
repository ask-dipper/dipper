// app.folder.rename: a folder's new name on the Apps page, for everyone (concept/apps.md#folders).
// app.set moves one app into a folder or out of it.
import { AppId, Title } from "@dipper/contracts";
import Type from "typebox";
import { renameFolder } from "../apps/folders.ts";
import { COMMITS } from "../apps/settings.ts";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";

export const appFolderRename = defineCommand({
  name: "app.folder.rename",
  description: `Renames a folder on the Apps page for everyone, with every app in it. Any editor who sees the folder can. It changes nothing else about the apps, so locked ones and ones the person can't see move with it. A name another folder has is refused. ${COMMITS}`,
  input: Type.Object(
    {
      folder: Type.String({
        ...Title,
        description: "The folder's name now, as app.list gives it.",
      }),
      to: Type.String({ ...Title, description: "Its new name." }),
    },
    strict,
  ),
  output: Type.Object(
    {
      folder: Type.String({ description: "The folder's new name." }),
      apps: Type.Array(AppId, { description: "The apps in it that the person can see." }),
    },
    strict,
  ),
  effects: "write",
  mcp: "analyst",
  role: "editor",
  example: { folder: "Monthly review", to: "Monthly business review" },
  run: async ({ folder, to }, context) => ({
    result: { folder: to, apps: await renameFolder(context, folder, to) },
  }),
});
