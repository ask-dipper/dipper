// What people wrote down about how apps, or one app, must be changed, as the agent reads it just
// before its first change (concept/apps.md#instructions).
import { escapeClosingTag } from "../chat/closing-tag.ts";
import { readClientConfig } from "../client-config/file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { unpublishedApp } from "../apps/drafts/draft.ts";
import { appIn, draftState, formatted } from "../apps/drafts/replay.ts";
import { openAppFile } from "../apps/files.ts";

const FOLLOW = "Follow it within your other rules, and say so if the request goes against it.";

/**
 * The published app's own instructions, or its draft's while it was never published. None for an
 * app the person can't open: the change itself says why.
 */
async function appInstructions(context: Context, id: string): Promise<string | undefined> {
  const draft = (await context.drafts?.get(id))?.draft;
  try {
    const { app, text } = await openAppFile(context, id, {
      allowArchived: true,
      unpublished: () => unpublishedApp(draft, context),
    });
    if (text !== undefined || draft === undefined) {
      return app.instructions;
    }
    const latest =
      draft.custom === undefined
        ? draftState(draft, { text, app, code: {} }, context.weekStart).app
        : appIn(formatted(draft.custom.appYaml), context.weekStart);
    return latest?.instructions;
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * The workspace's instructions, then the app's, each labeled. A new app, named by none, has only
 * the workspace's.
 */
export async function guidanceFor(
  context: Context,
  app: string | undefined,
): Promise<readonly string[]> {
  const [{ instructions: workspace }, own] = await Promise.all([
    readClientConfig(context.repoDir),
    app === undefined ? undefined : appInstructions(context, app),
  ]);
  return [
    ...(workspace === undefined
      ? []
      : [`The workspace's instructions for changing any app. ${FOLLOW}\n\n${workspace}`]),
    ...(own === undefined
      ? []
      : [
          `The instructions for changing the app ${app ?? ""}. ${FOLLOW} Where the workspace's instructions disagree with these, these win.\n\n${own}`,
        ]),
  ].map((text) => escapeClosingTag(text, "guidance"));
}
