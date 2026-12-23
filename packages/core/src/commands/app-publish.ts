// Publish, history, and restore (concept/edit-lifecycle.md#history-and-restore). Publish commits
// the draft in the client repo as the person; history is git log for the app's file; restore puts
// an earlier version into the draft, where it goes through Review and publish like any change.
import { strict } from "../strict.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import {
  changeAppDraft,
  openAppDraft,
  publishAppDraft,
  readDraftView,
  withEntries,
} from "../apps/drafts/draft.ts";
import { publishWorkbook } from "../apps/workbook/review.ts";
import { isWorkbookApp } from "../apps/workbook/state.ts";
import { isCustomApp, publishCustomDraft, restoreCustomVersion } from "../apps/custom/draft.ts";
import { hashOf } from "../apps/drafts/replay.ts";
import {
  DraftView,
  Published,
  PublishedVersion,
  SeenVersion,
  type DraftEntry,
} from "../apps/drafts/schema.ts";
import { appFile, findApp } from "../apps/files.ts";
import { canLock } from "../apps/permissions.ts";
import { fileAt, fileLog, isGitRoot } from "../repo/git.ts";
import { AppId, type App } from "@dipper/contracts";
import { summarize } from "../apps/summary.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";

export const appPublish = defineCommand({
  name: "app.publish",
  summary: "Publishes an app's draft and commits it to the workspace repo.",
  example: { app: "weekly-sales", version: 3 },
  description:
    "Publishes an app's whole draft for any app kind (dashboard, document, spreadsheet, or custom app): checks it, writes the app file, and commits it as the person with a message made from the changes. A draft with problems isn't published, and the error lists them. Where the app file changed outside the draft since it began, publishing replaces those changes with the draft, keeping only the file's settings; app.draft.get says so under drift. With version, a draft that changed since that version is refused too. Any editor who can see the app can, unless it is locked.",
  input: Type.Object(
    {
      app: AppId,
      version: Type.Optional(
        Type.Integer({
          minimum: 0,
          description:
            "The draft's version you read, from app.get or app.draft.get. If the draft changed since, publish is refused as a conflict, so nothing you didn't read is published. The in-app agent must send it. Leave it out to publish the draft as it is now.",
        }),
      ),
    },
    strict,
  ),
  output: Published,
  effects: "write",
  role: "editor",
  run: async ({ app: id, version }, context) => {
    const { app, ...published } = (await isCustomApp(context, id))
      ? await publishCustomDraft(context, id, version)
      : (await isWorkbookApp(context, id))
        ? await publishWorkbook(context, id, version)
        : await publishAppDraft(context, id, version);
    const summary = await summarize(context, app);
    const note =
      summary.visibility === "restricted" && summary.groups.length === 0
        ? "Only the owner and admins can see this app. Share it with app.set."
        : undefined;
    return {
      result: {
        app: summary,
        ...published,
        ...(note === undefined ? {} : { note }),
      },
    };
  },
});

export const appHistory = defineCommand({
  name: "app.history",
  description:
    "Lists each published version of an app, newest first: its commit, who published it, when, and the message made from its changes. Empty where the client repo keeps no history.",
  input: Type.Object({ app: AppId }, strict),
  output: Type.Array(PublishedVersion),
  effects: "read",
  role: "viewer",
  run: async ({ app: id }, context) => {
    const { custom } = await findApp(context, id);
    const file = custom === undefined ? appFile(id) : join("apps", id);
    return { result: await fileLog(context.repoDir, file) };
  },
});

/** The app file at the commit, for an app the person can see. */
async function versionAt(repoDir: string, id: string, commit: string): Promise<string> {
  const text = (await isGitRoot(repoDir)) ? await fileAt(repoDir, commit, appFile(id)) : undefined;
  if (text === undefined) {
    throw new CommandError("not_found", `The app ${id} has no version at ${commit}.`);
  }
  return text;
}

/** The `access` an app file names, whether or not the rest of it still checks. */
function accessIn(text: string): unknown {
  const value: unknown = parse(text);
  return typeof value === "object" && value !== null && "access" in value
    ? value.access
    : undefined;
}

/**
 * Throws unless the person may restore this version. A version shared with other people than the
 * app is now could show its old content to people who couldn't see it then, so only the app's
 * owner and admins restore one.
 */
function mayRestore(app: App, text: string, context: Context): void {
  if (!Value.Equal(accessIn(text), app.access) && !canLock(app, context.person)) {
    throw new CommandError(
      "forbidden",
      "That version was shared with different people, so only the app's owner and admins can restore it.",
    );
  }
}

export const appRestoreVersion = defineCommand({
  name: "app.restore_version",
  description:
    "Puts an earlier published version of an app, from app.history, into its draft as one change, to review and publish like any other. The app's owner, lock, and sharing stay as they are now. If the draft already has changes, it is refused unless replace is true, which discards them. With version, a draft that changed since that version is refused too. Any editor who can see the app can, unless it is locked.",
  input: Type.Object(
    {
      app: AppId,
      commit: Type.String({
        pattern: "^[0-9a-f]{7,40}$",
        description: "A commit from app.history.",
      }),
      replace: Type.Optional(
        Type.Boolean({ description: "True discards the draft's changes first." }),
      ),
      version: SeenVersion,
    },
    strict,
  ),
  output: DraftView,
  effects: "write",
  draft: true,
  role: "editor",
  run: async ({ app: id, commit, replace = false, version }, context) => {
    if (await isCustomApp(context, id)) {
      return { result: await restoreCustomVersion(context, id, commit, replace, version) };
    }
    // Who may edit the app comes first, so a locked app says so before any version is read.
    const { app } = await openAppDraft(context, id, { change: true });
    const text = await versionAt(context.repoDir, id, commit);
    mayRestore(app, text, context);
    const entry: DraftEntry = {
      kind: "restore",
      id: randomUUID(),
      by: context.person.email,
      at: context.now().toISOString(),
      commit,
      text,
    };
    await changeAppDraft(
      context,
      id,
      (draft, { text: now }) => {
        if (draft.entries.length > 0 && !replace) {
          throw new CommandError(
            "conflict",
            `The draft already has ${String(draft.entries.length)} changes. Restore with replace: true to discard them.`,
          );
        }
        const from =
          replace && now !== undefined
            ? { ...draft, base: { text: now, hash: hashOf(now) }, entries: [] }
            : draft;
        return withEntries(context, from, [entry]);
      },
      version,
    );
    return { result: await readDraftView(context, id) };
  },
});
