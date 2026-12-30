// What the question before a publish or a discard says of the records saved in an app's draft, for a
// custom app and for a grid app's cards alike.
import type { CustomDraftRecords } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { ifRefused } from "../errors.ts";
import { draftRecords, recordsToDiscard } from "./custom/draft-records.ts";
import type { DiscardRecords } from "./drafts/schema.ts";
import { readPackage } from "./package.ts";

/** The draft's package, or undefined when it has no draft, or one that can't be read as it is. */
async function draftPackage(context: Context, id: string) {
  const draft = (await context.drafts?.get(id))?.draft;
  if (draft === undefined || draft.workbook !== undefined) {
    return undefined;
  }
  const opened = await readPackage(context, id, true).catch(ifRefused(undefined, "invalid_input"));
  return opened === undefined
    ? undefined
    : { app: opened.app, published: draft.base.hash !== null };
}

/** The records in an app's draft as it stands, or undefined when it holds none. */
export async function recordsInDraft(
  context: Context,
  id: string,
): Promise<CustomDraftRecords | undefined> {
  const opened = await draftPackage(context, id);
  return opened && draftRecords(context, opened.app, !opened.published);
}

/**
 * The records a discard of the draft would keep. A notebook's draft holds what its steps returned
 * instead, which goes with it.
 */
export async function discardOfDraft(
  context: Context,
  id: string,
): Promise<DiscardRecords | undefined> {
  const opened = await draftPackage(context, id);
  return opened === undefined || opened.app.analysis === true
    ? undefined
    : recordsToDiscard(context, id, opened.published);
}
