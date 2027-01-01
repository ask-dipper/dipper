// Publishing an app's draft, which commits it in the client repo as the person, and the app's
// earlier versions, which version.restore puts in the draft (concept/edit-lifecycle.md).
import { strict } from "../strict.ts";
import { randomUUID } from "node:crypto";
import { withWriteLock } from "../repo/lock.ts";
import { currentViewer } from "../access/file.ts";
import { restoreCommit, appVersions } from "../apps/history.ts";
import Type from "typebox";
import { withEntries } from "../apps/drafts/draft.ts";
import { appDraftKind } from "./app-draft-kind.ts";
import { restoredFiles } from "../apps/custom/restored-tables.ts";
import { codeAt } from "../apps/components/files.ts";
import { DraftView, Published, type DraftEntry } from "../apps/drafts/schema.ts";
import type { VersionKind } from "../drafts/version-kind.ts";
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
    "Publishes an app's whole draft for any app kind (dashboard, notebook, slide deck, spreadsheet, or custom app): checks it, writes the app file, and commits it as the person with a message made from the changes. A draft with problems isn't published, and the error lists them. Nor is a published app's draft with no changes left. Where the app file changed outside the draft since it began, publishing replaces those changes with the draft, keeping only the file's settings; app.draft.get says so under drift. With version, a draft that changed since that version is refused too. Any editor who can see the app can, unless it is locked. A custom app with saved checks also needs a passing app.custom.test run on this exact version. Records and personal preferences saved while previewing the draft are deleted, never copied to the live app.",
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
    },
    strict,
  ),
  output: Published,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ app: id, version, acknowledge }, context) => {
    const kind = await appDraftKind(context, id);
    const { app, ...published } = await kind.publish(context, id, version, { acknowledge });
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

/** The app file at the commit, for an app the person can see. */
async function versionAt(repoDir: string, id: string, commit: string): Promise<string> {
  const text = await fileAt(repoDir, commit, appFile(id));
  if (text === undefined) {
    throw new CommandError("not_found", `The app ${id} has no version at ${commit}.`);
  }
  return text;
}

export const appVersionKind: VersionKind = {
  noun: "app",
  name: AppId,
  output: DraftView,
  list: async (context, id) =>
    withWriteLock(
      context.repoDir,
      async () => {
        const viewer = await currentViewer(context);
        return appVersions(viewer, await findApp(viewer, id));
      },
      { signal: context.signal },
    ),
  restore: async (context, { name: id, commit: requested, replace, version }) => {
    const kind = await appDraftKind(context, id);
    if ("restore" in kind) {
      return kind.restore(context, id, requested, replace, version);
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
    return result;
  },
};
