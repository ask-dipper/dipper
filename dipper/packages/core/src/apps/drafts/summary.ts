// What a person may learn about drafts in app.list, app.get and a publish or discard approval.
import Type, { type Static } from "typebox";
import { ListedDraft } from "../../drafts/schemas.ts";
import type { App, AppSummary, DraftInfo } from "@dipper/contracts";
import { hasRole } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { isVersion, storeOf } from "../../drafts/store.ts";
import { CommandError } from "../../errors.ts";
import { openApp } from "../files.ts";
import { canEdit, mustEdit } from "../permissions.ts";
import { appSummary, publishedSummaries } from "../summary.ts";
import { openAppDraft, publishedText, unpublishedApp } from "./draft.ts";
import type { DraftTold } from "../../drafts/versioned.ts";
import { publishedDraft } from "./publication.ts";
import { changesSentence, draftState, titlesIn } from "./replay.ts";
import type { Draft, DraftBody } from "./schema.ts";

/** The changes of a workbook's or a custom app's draft, which it keeps in place of entries. */
function receiptsOf(
  draft: DraftBody | undefined,
): readonly { readonly summary: string; readonly by: string }[] | undefined {
  return draft?.workbook?.changes ?? draft?.custom?.changes;
}

function infoOf(draft: Draft): DraftInfo {
  return {
    version: draft.version,
    changes: (receiptsOf(draft) ?? draft.entries).length,
    updatedAt: draft.updatedAt,
    published: draft.base.hash !== null,
  };
}

/** The app's draft info, for someone who may edit the app. */
export async function draftInfo(context: Context, app: App): Promise<DraftInfo | undefined> {
  if (context.drafts === undefined || !canEdit(app, context.person)) {
    return undefined;
  }
  const stored = await publishedDraft(context, app.id);
  return stored?.draft ? infoOf({ ...stored.draft, version: stored.version }) : undefined;
}

function editableApp(context: Context, draft: DraftBody): App | undefined {
  const app = unpublishedApp(draft, context);
  return app !== undefined && canEdit(app, context.person) ? app : undefined;
}

/**
 * Why app.get finds no app with the id, for someone who may read the app's draft: it was never
 * published and exists only as a draft. Undefined for everyone else, who learn nothing of drafts.
 */
export async function onlyADraft(context: Context, id: string): Promise<CommandError | undefined> {
  if (context.drafts === undefined || (await publishedText(context.repoDir, id)) !== undefined) {
    return undefined;
  }
  const { draft } = await context.drafts.get(id);
  if (draft === undefined || editableApp(context, draft) === undefined) {
    return undefined;
  }
  if (draft.custom !== undefined) {
    return new CommandError(
      "not_found",
      `App ${id} is an unpublished custom app draft. Read its review status with draft.get ${JSON.stringify({ kind: "app", name: id })} or its files with app.custom.get ${JSON.stringify({ app: id, draft: true })}, and publish it with draft.publish.`,
    );
  }
  return new CommandError(
    "not_found",
    `App ${id} isn't published yet, and app.get reads only published apps. It exists as a draft: read it with draft.get ${JSON.stringify({ kind: "app", name: id })}, and publish it with draft.publish.`,
  );
}

/** Add a visible draft to each published app, then list any never-published apps the editor can see. */
export async function listWithDrafts(context: Context, archived: boolean): Promise<AppSummary[]> {
  const summaries = await publishedSummaries(context, archived);
  if (context.drafts === undefined || !hasRole(context.person, "editor")) {
    return summaries;
  }
  const drafts = new Map((await context.drafts.list()).map((draft) => [draft.app, draft]));
  const listed = summaries.map((summary) => {
    const draft = drafts.get(summary.id);
    drafts.delete(summary.id);
    const editor = summary.can.edit || summary.can.restore;
    return draft === undefined || !editor ? summary : { ...summary, draft: infoOf(draft) };
  });
  if (archived) {
    return listed;
  }
  for (const draft of drafts.values()) {
    const app = editableApp(context, draft);
    if (app !== undefined) {
      const { createdAt, updatedAt } = draft;
      listed.push({
        ...appSummary(app, context.person, { createdAt, updatedAt }),
        draft: infoOf(draft),
      });
    }
  }
  return listed;
}

/** One app's draft, as draft.list gives it. */
export const ListedAppDraft = Type.Object({
  ...ListedDraft.properties,
  kind: Type.Literal("app"),
});

/** The drafts of apps the person may edit. */
export async function listedAppDrafts(context: Context): Promise<Static<typeof ListedAppDraft>[]> {
  const shown = await listWithDrafts(context, false);
  const titles = new Map(shown.flatMap(({ id, title, draft }) => (draft ? [[id, title]] : [])));
  return ((await context.drafts?.list()) ?? []).flatMap((draft) => {
    const title = titles.get(draft.app);
    const last = (receiptsOf(draft) ?? draft.entries).at(-1);
    const { app: name, createdBy, updatedAt: at, version } = draft;
    return title === undefined
      ? []
      : [{ kind: "app" as const, name, title, by: last?.by ?? createdBy, at, version }];
  });
}

/** What the changes to a workbook's or a custom app's draft did, for someone who may edit the app. */
async function receiptSummary(
  context: Context,
  id: string,
  draft: DraftBody,
  receipts: readonly { readonly summary: string }[],
): Promise<DraftTold | undefined> {
  const app = draft.base.hash === null ? editableApp(context, draft) : await openApp(context, id);
  if (app === undefined) {
    return undefined;
  }
  mustEdit(app, context.person);
  const summary = receipts.map((receipt) => receipt.summary).join(", ");
  // The AI model words each change to a custom app, so those aren't Dipper's description.
  return draft.custom === undefined ? { summary } : { summary, described: null };
}

/**
 * The changes in the app's draft at this version, in the words of the commit message publish
 * writes, for whoever is asked to allow its publish.
 */
export async function draftSummary(
  context: Context,
  id: string,
  version: number,
): Promise<DraftTold | undefined> {
  try {
    const stored = await storeOf(context.drafts).get(id);
    const receipts = receiptsOf(stored.draft);
    if (stored.draft !== undefined && receipts !== undefined) {
      return isVersion(stored, version)
        ? await receiptSummary(context, id, stored.draft, receipts)
        : undefined;
    }
    const opened = await openAppDraft(context, id, { change: false });
    const { draft } = opened.stored;
    if (draft === undefined || !isVersion(opened.stored, version)) {
      return undefined;
    }
    const state = draftState(draft, opened, context.weekStart);
    const titleOf = titlesIn(state.published, state.app);
    const said = (named?: number): string | undefined =>
      changesSentence(draft.entries, titleOf, opened.text === undefined, named);
    const [summary, described] = [said(), said(Infinity)];
    return summary === undefined || described === undefined ? undefined : { summary, described };
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}
