// app.set: the app's settings menu (concept/interface.md#app-and-hub-pages), its title, description, icon,
// folder, who sees it, owner, lock, and archive. Each call commits once, like a publish. Who may change
// what is in apps/permissions.ts.
import { strict } from "../strict.ts";
import Type from "typebox";
import { changeApp } from "../apps/change.ts";
import { AppId, AppSettingsResult } from "@dipper/contracts";
import { COMMITS, settingsChange, SettingsInput } from "../apps/settings.ts";
import { summarize } from "../apps/summary.ts";
import { defineCommand } from "../command.ts";

export const appSet = defineCommand({
  name: "app.set",
  description: `Changes an app's settings, the ones its settings menu holds: its title and description, its icon and color, the folder it is in on the Apps page, a spreadsheet's instructions, who sees it, its owner, its lock, or whether it is archived. Give only the settings to change. Asked for an icon or a color without one named, pick one that fits what it is about. Who sees it is the groups a restricted app names, or everyone who can sign in for a workspace app: a group that can't see the app's metrics and dimensions whatever scopes its people hold is refused, and where only a scope shows some of them, restricted says what people without the scope see. people shares it with people by name, each to view, comment, or edit, whatever their role: their own groups and scopes still decide what data they see, and restricted says what they can't. Any editor who can edit the app changes its title, description, icon, folder, instructions, sharing, and archive, unless it is locked. Only its owner and admins lock and unlock it, and only admins hand it to another owner. Archive or restore it on its own. ${COMMITS}`,
  input: Type.Object({ app: AppId, ...SettingsInput }, strict),
  output: AppSettingsResult,
  effects: "write",
  mcp: "analyst",
  // Admins lock and hand over apps whatever their role; the change checks who may make each setting.
  role: "editor",
  orAdmin: true,
  example: { app: "weekly-sales", title: "Sales by week" },
  run: async ({ app: id, ...settings }, context) => {
    const change = await settingsChange(context, id, settings);
    const { app, ...notes } = await changeApp(context, id, change);
    return { result: { ...(await summarize(context, app)), ...notes } };
  },
});
