// The records people enter while trying a custom app's draft, and what a publish does with them: a
// first publish can copy them to the live app, and any it leaves out can be restored for a while.
import type { App, CustomDraftRecords, CustomReview, TableCount } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { checkedFile } from "../files.ts";
import { listed } from "../../listed.ts";

/** How long Dipper keeps the draft records a publish left out. */
export const KEPT_RECORD_DAYS = 30;

export const RecordsChoice = Type.Enum(["copy", "keep"], {
  description: `Custom apps only: what happens to the records entered in the draft, counted in app.draft.get and app.custom.check under records. "copy" moves them to the live app, on the app's first publish only, and is what a first publish does when this is left out. "keep" leaves them out of the live app and keeps them ${String(KEPT_RECORD_DAYS)} days, readable with app.table.find and kept: true and restorable with app.table.restore. Every later publish does that.`,
});
export type RecordsChoice = Static<typeof RecordsChoice>;

const countText = ({ table, count }: TableCount): string =>
  `${String(count)} ${count === 1 ? "record" : "records"} in ${table}`;

function says(tables: readonly TableCount[], firstPublish: boolean): string {
  const held = `This draft has ${listed(tables.map(countText))}.`;
  const kept = `for ${String(KEPT_RECORD_DAYS)} days, so they can be restored.`;
  return firstPublish
    ? `${held} Publishing copies them to the live app unless you choose to leave them out. Dipper keeps records you leave out ${kept}`
    : `${held} Publishing leaves them out of the live app and keeps them ${kept}`;
}

/** The records in the tables the draft declares, or undefined when there are none. */
export async function draftRecords(
  context: Context,
  app: App,
  firstPublish: boolean,
): Promise<CustomDraftRecords | undefined> {
  const declared = app.custom?.capabilities.tables ?? [];
  if (declared.length === 0 || context.customState === undefined) {
    return undefined;
  }
  const found = new Map(
    (await context.customState.countRecords(app.id, "draft")).map(({ table, count }) => [
      table,
      count,
    ]),
  );
  const tables = declared.map((table) => ({ table, count: found.get(table) ?? 0 }));
  return tables.some(({ count }) => count > 0)
    ? { firstPublish, tables, says: says(tables, firstPublish) }
    : undefined;
}

export const withRecords = (
  review: CustomReview,
  records: CustomDraftRecords | undefined,
): CustomReview => (records === undefined ? review : { ...review, records });

/** The tables whose draft records this publish copies to the live app. */
export function tablesToCopy(
  app: App,
  firstPublish: boolean,
  choice: RecordsChoice | undefined,
): readonly string[] {
  if (!firstPublish && choice === "copy") {
    throw new CommandError(
      "invalid_input",
      `${app.title} is already published, and only an app's first publish can copy its draft's records. Publish without copying them, then add them with app.table.restore.`,
    );
  }
  return firstPublish && choice !== "keep" ? (app.custom?.capabilities.tables ?? []) : [];
}

/** The records in an app's draft as it stands, or undefined when it holds none. */
export async function recordsInDraft(
  context: Context,
  id: string,
): Promise<CustomDraftRecords | undefined> {
  const draft = (await context.drafts?.get(id))?.draft;
  const checked =
    draft?.custom === undefined
      ? undefined
      : checkedFile(id, draft.custom.appYaml, context.weekStart);
  return draft !== undefined && checked?.ok === true
    ? draftRecords(context, checked.app, draft.base.hash === null)
    : undefined;
}
