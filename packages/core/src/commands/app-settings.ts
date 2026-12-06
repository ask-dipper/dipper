// app.set: the app's settings menu (concept/interface.md#app-and-hub-pages), its title, description, icon,
// who sees it, owner, lock, and archive. Each call commits once, like a publish. Who may change
// what is in apps/permissions.ts.
import { strict } from "../strict.ts";
import Type from "typebox";
import { changeApp } from "../apps/change.ts";
import { AppId, AppSummary } from "@dipper/contracts";
import { checkedGroups, COMMITS, settingsChange, SettingsInput } from "../apps/settings.ts";
import { summarize } from "../apps/summary.ts";
import { accessProblems, restrictedNotes } from "../apps/validate.ts";
import { defineCommand } from "../command.ts";

const Restricted = Type.Array(Type.String(), {
  description:
    'With visibility, one line for each group whose people see "Restricted" in place of some of the app\'s metrics and dimensions unless they hold a scope. Empty when everyone the app is shared with sees all of it.',
});

export const appSet = defineCommand({
  name: "app.set",
  description: `Changes an app's settings, the ones its settings menu holds: its title and description, its icon and color, who sees it, its owner, its lock, or whether it is archived. Give only the settings to change. Asked for an icon or a color without one named, pick one that fits what it is about. Who sees it is the groups a restricted app names, or everyone who can sign in for a workspace app: a group that can't see the app's metrics and dimensions whatever scopes its people hold is refused, and where only a scope shows some of them, restricted says what people without the scope see. Any editor who can see the app changes its title, description, icon, sharing, and archive, unless it is locked. Only its owner and admins lock and unlock it, and only admins hand it to another owner. Archive or restore it on its own. ${COMMITS}`,
  input: Type.Object({ app: AppId, ...SettingsInput }, strict),
  output: Type.Object({ ...AppSummary.properties, restricted: Type.Optional(Restricted) }, strict),
  effects: "write",
  // Admins lock and hand over apps whatever their role; the change checks who may make each setting.
  role: "editor",
  orAdmin: true,
  example: { app: "weekly-sales", title: "Sales by week" },
  run: async ({ app: id, ...settings }, context) => {
    const change = await settingsChange(context, id, settings);
    const { visibility, groups = [] } = settings;
    if (visibility === undefined) {
      return { result: await summarize(context, await changeApp(context, id, change)) };
    }
    const names = await checkedGroups(context, "app", groups, visibility === "workspace");
    const shared = await changeApp(context, id, {
      ...change,
      check: async (next) => accessProblems(next, context.cube, names),
    });
    const restricted = await restrictedNotes(shared, context.cube, names);
    return { result: { ...(await summarize(context, shared)), restricted } };
  },
});
