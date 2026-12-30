// Publish, history, and restore (concept/edit-lifecycle.md#history-and-restore). Publish commits
// the draft in the client repo as the person; history is git log for the app's file; restore puts
// an earlier version into the draft, where it goes through Review and publish like any change.
import { strict } from "../strict.ts";
import { randomUUID } from "node:crypto";
import { withWriteLock } from "../repo/lock.ts";
import { currentViewer } from "../access/subjects.ts";
import { restoreCommit, subjectHistory } from "../apps/subject-history.ts";
import Type from "typebox";
import { withEntries } from "../apps/drafts/draft.ts";
import { RecordsChoice } from "../apps/custom/draft-records.ts";
import { appDraftKind } from "./app-draft-kind.ts";
import { restoredFiles } from "../apps/custom/restored-tables.ts";
import { codeAt } from "../apps/components/files.ts";
import {
  DraftView,
  Published,
  PublishedVersion,
  SeenVersion,
  type DraftEntry,
} from "../apps/drafts/schema.ts";
import { appFile, findApp } from "../apps/files.ts";
import { mustRestore } from "../apps/permissions.ts";
import { fileAt } from "../repo/git.ts";
import { AppId, CustomSavedPath } from "@dipper/contracts";
import { summarize } from "../apps/summary.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { editAndPreview } from "./app-cube-drafts.ts";
import { hashOf } from "../drafts/text-edit.ts";

export const appPublish = defineCommand({
  name: "app.publish",
  summary: "Publishes an app's draft and commits it to the workspace repo.",
  example: { app: "weekly-sales", version: 3 },
  description:
    "Publishes an app's whole draft for any app kind (dashboard, document, spreadsheet, or custom app): checks it, writes the app file, and commits it as the person with a message made from the changes. A draft with problems isn't published, and the error lists them. Nor is a published app's draft with no changes left. Where the app file changed outside the draft since it began, publishing replaces those changes with the draft, keeping only the file's settings; app.draft.get says so under drift. With version, a draft that changed since that version is refused too. Any editor who can see the app can, unless it is locked. A custom app with saved checks also needs a passing app.custom.test run on this exact version. The first publish of an app whose own code saves records copies those entered in its draft to the live app unless records is \"keep\"; a later publish leaves them out and keeps them for 30 days. Personal preferences set in the draft are cleared.",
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
      acknowledge: Type.Optional(
        Type.Array(CustomSavedPath, {
          minItems: 1,
          uniqueItems: true,
          description:
            "Custom apps only: the saved checks that failed against live data or couldn't run, which the person has seen and accepts. Never fill this in without asking them.",
        }),
      ),
      records: Type.Optional(RecordsChoice),
    },
    strict,
  ),
  output: Published,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ app: id, version, acknowledge, records }, context) => {
    const kind = await appDraftKind(context, id);
    const { app, ...published } = await kind.publish(context, id, version, {
      acknowledge,
      records,
    });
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

/** The app's whole folder, which holds its code when it has any, besides its app.yaml. */
export const appHistory = defineCommand({
  name: "app.history",
  description:
    "Lists each published version of an app, newest first: its commit, who published it, when, and the message made from its changes. Empty where the client repo keeps no history.",
  input: Type.Object({ app: AppId }, strict),
  output: Type.Array(PublishedVersion),
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async ({ app: id }, context) => {
    return withWriteLock(
      context.repoDir,
      async () => {
        const viewer = await currentViewer(context);
        const app = await findApp(viewer, id);
        return { result: await subjectHistory(viewer, app) };
      },
      { signal: context.signal },
    );
  },
});

/** The app file at the commit, for an app the person can see. */
async function versionAt(repoDir: string, id: string, commit: string): Promise<string> {
  const text = await fileAt(repoDir, commit, appFile(id));
  if (text === undefined) {
    throw new CommandError("not_found", `The app ${id} has no version at ${commit}.`);
  }
  return text;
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
  mcp: "analyst",
  draft: true,
  role: "editor",
  run: async ({ app: id, commit: requested, replace = false, version }, context) => {
    const kind = await appDraftKind(context, id);
    if ("restore" in kind) {
      return { result: await kind.restore(context, id, requested, replace, version) };
    }
    const result = await editAndPreview(
      context,
      id,
      async (draft, { app, text: now, code }) => {
        if (now === undefined) {
          throw new CommandError("not_found", `There is no app ${id}.`);
        }
        const commit = await restoreCommit(context, app, requested);
        const text = await versionAt(context.repoDir, id, commit);
        mustRestore(app, text, context.person);
        const earlier = await codeAt(context.repoDir, id, commit);
        const { files } = restoredFiles(code, earlier, commit.slice(0, 7));
        const entry: DraftEntry = {
          kind: "restore",
          id: randomUUID(),
          by: context.person.email,
          at: context.now().toISOString(),
          commit,
          text,
          files,
        };
        if (draft.entries.length > 0 && !replace) {
          throw new CommandError(
            "conflict",
            `The draft already has ${String(draft.entries.length)} changes. Restore with replace: true to discard them.`,
          );
        }
        const from = replace
          ? { ...draft, base: { text: now, hash: hashOf(now) }, entries: [] }
          : draft;
        return withEntries(context, from, [entry], code);
      },
      version,
    );
    return { result };
  },
});
