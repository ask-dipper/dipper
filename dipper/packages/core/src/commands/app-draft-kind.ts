// Review, discard, publish and restore use the same draft kind. The selected operation
// opens the draft itself: this choice is not a check of access or a version to write against.
import type { App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { ifRefused } from "../errors.ts";
import { findApp } from "../apps/files.ts";
import { discardAppDraft, publishAppDraft } from "../apps/drafts/draft.ts";
import { discardWorkbook, publishWorkbook, readWorkbookDraft } from "../apps/workbook/review.ts";
import {
  discardCustomDraft,
  publishCustomDraft,
  readCustomDraftView,
  restoreCustomVersion,
} from "../apps/custom/draft.ts";
import { readPreviewedDraft } from "./app-cube-drafts.ts";

const dashboard = { read: readPreviewedDraft, discard: discardAppDraft, publish: publishAppDraft };
const workbook = { read: readWorkbookDraft, discard: discardWorkbook, publish: publishWorkbook };
const custom = {
  read: readCustomDraftView,
  discard: discardCustomDraft,
  publish: publishCustomDraft,
  restore: restoreCustomVersion,
};

type DraftKind = typeof dashboard | typeof custom | typeof workbook;

function liveWorkbook(app: App | undefined): boolean {
  return app?.workbook !== undefined && app.archived === undefined;
}

export async function appDraftKind(context: Context, id: string): Promise<DraftKind> {
  const draft = (await context.drafts?.get(id))?.draft;
  if (draft?.custom !== undefined) {
    return custom;
  }
  const app = await findApp(context, id).catch(ifRefused(undefined, "not_found"));
  if (app?.custom !== undefined) {
    return custom;
  }
  // A pending workbook change identifies its draft even after archiving. Otherwise
  // only an open spreadsheet uses workbook review.
  if (draft?.workbook !== undefined || liveWorkbook(app)) {
    return workbook;
  }
  return dashboard;
}
