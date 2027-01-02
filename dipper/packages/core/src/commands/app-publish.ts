// Publishing an app's draft, which commits it in the client repo as the person, and the app's
// earlier versions, which version.restore puts in the draft, or saves over a slide deck (concept/edit-lifecycle.md).
import { randomUUID } from "node:crypto";
import { withWriteLock } from "../repo/lock.ts";
import { currentViewer } from "../access/file.ts";
import { restoreCommit, appVersions } from "../apps/history.ts";
import Type from "typebox";
import { withEntries } from "../apps/drafts/draft.ts";
import { appDraftKind } from "./app-draft-kind.ts";
import { restoredFiles } from "../apps/custom/restored-tables.ts";
import { codeAt } from "../apps/components/files.ts";
import { DraftView, Published, SavedDeck, type DraftEntry } from "../apps/drafts/schema.ts";
import type { VersionKind } from "../drafts/version-kind.ts";
import { appFile, findApp } from "../apps/files.ts";
import { mustRestore } from "../apps/permissions.ts";
import { fileAt } from "../repo/git.ts";
import { AppId, CustomSavedPath } from "@dipper/contracts";
import { summarize } from "../apps/summary.ts";
import type { DraftStep } from "../drafts/kind.ts";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { saveChange } from "./app-cube-drafts.ts";
import { hashOf } from "../drafts/text-edit.ts";

const Acknowledge = Type.Array(CustomSavedPath, {
  minItems: 1,
  uniqueItems: true,
  description:
    "Custom apps only: the saved checks that failed against live data or couldn't run, which the person has seen and accepts. Never fill this in without asking them.",
});

export const appPublishStep: DraftStep = {
  output: Published,
  extraInput: { acknowledge: Type.Optional(Acknowledge) },
  run: async ({ name: id, version, extra }, context) => {
    const kind = await appDraftKind(context, id);
    const accepted = extra?.["acknowledge"];
    const acknowledge = Value.Check(Acknowledge, accepted) ? accepted : undefined;
    const { app, ...published } = await kind.publish(context, id, version, { acknowledge });
    const summary = await summarize(context, app);
    const note =
      summary.visibility === "restricted" &&
      summary.groups.length === 0 &&
      summary.people === undefined
        ? "Only the owner and admins can see this app. Share it with app.set."
        : undefined;
    return { app: summary, ...published, ...(note === undefined ? {} : { note }) };
  },
};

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
  output: Type.Union([DraftView, SavedDeck]),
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
    return saveChange(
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
  },
};
