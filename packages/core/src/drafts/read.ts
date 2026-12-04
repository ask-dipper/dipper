// The app a read command draws: the published app, or for an editor who asks, the app as its draft
// would publish it (concept/edit-lifecycle.md#app-drafts). Viewers never read a draft.
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { openApp } from "../apps/files.ts";
import type { App } from "../apps/schema.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { draftIn, openDraft } from "./open.ts";
import { stateOf } from "./view.ts";

/** The input that asks a read command for the app's draft. */
export const FromDraft = Type.Optional(
  Type.Boolean({
    description:
      "True reads the app as its draft would publish it, for Review. Editors who can edit the app only; an app with no draft answers not_found.",
  }),
);

/** The app as its draft would publish it. Throws when the draft has problems that stop that. */
async function draftApp(context: Context, id: string): Promise<App> {
  if (!hasRole(context.person, "editor")) {
    throw new CommandError("forbidden", "Only editors can read an app's draft.");
  }
  const opened = await openDraft(context, id, { change: false });
  const { app, problems } = stateOf(context, opened, draftIn(opened));
  if (app === undefined) {
    throw new CommandError(
      "invalid_input",
      `The draft of ${opened.app.title} can't be drawn yet: ${problems.join(" ")}`,
    );
  }
  return app;
}

/** The app to read: its draft when `draft` is true, and otherwise the published app. */
export async function appToRead(context: Context, id: string, draft = false): Promise<App> {
  return draft ? draftApp(context, id) : openApp(context, id);
}
