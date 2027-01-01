import Type from "typebox";
import type { Person } from "../access/access.ts";
import { publishedView } from "../apps/workbook/state.ts";
import { findApp } from "../apps/files.ts";
import { linkOpenedApp } from "../apps/subjects.ts";
import { appCan, withCodeFor } from "../apps/permissions.ts";
import { AppId, AppSummary, OpenedApp, type App, type DraftInfo } from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { draftInfo, listWithDrafts, onlyADraft } from "../apps/drafts/summary.ts";

export const appList = defineCommand({
  name: "app.list",
  description:
    "Lists the apps the person's groups can see: their ids, titles, who sees them, when each last changed, and what the person may do with each. Archived apps are left out; editors list them alone with archived: true. Apps with problems are left out until dipper validate passes.",
  guidance:
    "Use it when the person asks which apps there are, or when discover finds no app for their words.",
  input: Type.Object(
    {
      archived: Type.Optional(
        Type.Boolean({ description: "True lists only the archived apps. Editors only." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(AppSummary),
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async ({ archived = false }, context) => ({
    result: await listWithDrafts(context, archived),
  }),
});

/**
 * The app as app.get returns it: the published app, with its draft's version for an editor. An
 * archived app keeps its definition to itself.
 */
function opened(app: App, person: Person, draft: DraftInfo | undefined): OpenedApp {
  const can = appCan(app, person);
  const { archived, ...live } = withCodeFor(app, person);
  if (archived !== undefined) {
    return { id: app.id, title: app.title, archived, can };
  }
  return draft === undefined ? { ...live, can } : { ...live, can, draft };
}

export const appGet = defineCommand({
  name: "app.get",
  description:
    "Returns a published app's definition: dashboard inputs, datasets, and layout; a slide deck's slides; a spreadsheet's workbook with authored cells, formulas, and revision; or a custom app's manifest and capabilities (not its source files — use app.custom.get for custom app files, tables, or draft files). An archived app returns only its title and who archived it and when. It reads only published apps: an app hidden from the person's groups, or one with problems, answers not_found, like a missing one. An app never published answers not_found too, but to someone who may edit its draft the error says it exists only as a draft and how to read it. An editor also gets the draft's version of a published app and how many changes it holds, and app.draft.get returns the draft for any app kind.",
  guidance:
    "Use it before you show, explain, or change an app: it gives the component ids, datasets, and inputs the other tools take. Read the open app with it when the question is about the page.",
  input: Type.Object({ app: AppId }, { additionalProperties: false }),
  output: OpenedApp,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async ({ app: id }, context) => {
    const app = await findApp(context, id).catch(async (error: unknown) => {
      throw (await onlyADraft(context, id)) ?? error;
    });
    await linkOpenedApp(context, app, "published");
    const view = await publishedView(context, app);
    const result = opened(view.app, context.person, await draftInfo(context, app));
    return { result: view.outputs ? { ...result, outputs: view.outputs } : result };
  },
});
