// The records people enter while trying the draft of an app whose code saves them, and what a publish does with them: a
// first publish can copy them to the live app, and any it leaves out can be restored for a while, as
// can those of a discarded draft.
import type { App, CustomDraftRecords, CustomReview, TableCount } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { capabilitiesOf } from "../capabilities.ts";
import { listed } from "../../listed.ts";
import { storeOf } from "../../drafts/store.ts";
import type { DiscardedRecords, DiscardRecords, DraftBody } from "../drafts/schema.ts";

/** How long Dipper keeps the draft records a publish left out or a discard dropped. */
export const KEPT_RECORD_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When the retention pass may delete records kept now. */
export const keptUntil = (now: Date): string =>
  new Date(now.getTime() + KEPT_RECORD_DAYS * DAY_MS).toISOString();

export const RecordsChoice = Type.Enum(["copy", "keep"], {
  description: `What happens to the records an app's own code saved in the draft, counted in app.draft.get and app.custom.check under records. "copy" moves them to the live app, on the app's first publish only, and is what a first publish does when this is left out. "keep" leaves them out of the live app and keeps them ${String(KEPT_RECORD_DAYS)} days, readable with app.table.find and kept: true and restorable with app.table.restore. Every later publish does that.`,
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
  const declared = capabilitiesOf(app).tables ?? [];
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
  return firstPublish && choice !== "keep" ? (capabilitiesOf(app).tables ?? []) : [];
}

/** The records a discard of the app's draft would keep, or undefined when the draft holds none. */
export async function recordsToDiscard(
  context: Context,
  id: string,
  published: boolean,
): Promise<DiscardRecords | undefined> {
  const tables = (await context.customState?.countRecords(id, "draft")) ?? [];
  if (tables.length === 0) {
    return undefined;
  }
  const held = `This draft has ${listed(tables.map(countText))}. Discarding keeps them for ${String(KEPT_RECORD_DAYS)} days`;
  return {
    tables,
    says: published
      ? `${held}, so they can be restored.`
      : `${held}. The app's owner or an admin can restore them to a new draft with the ID ${id}.`,
  };
}

/** What a discard says of the records it kept, or undefined when there were none. */
function discardedRecords(
  kept: readonly TableCount[],
  now: Date,
  published: boolean,
): DiscardedRecords | undefined {
  if (kept.length === 0) {
    return undefined;
  }
  const held = `Dipper keeps ${listed(kept.map(countText))} from the discarded draft for ${String(KEPT_RECORD_DAYS)} days.`;
  return {
    kept: [...kept],
    keptUntil: keptUntil(now),
    says: published
      ? `${held} Read them with app.table.find and kept: true, and restore them with app.table.restore. For a table the live app doesn't have, add it to a draft and restore with draft: true.`
      : `${held} The app's owner or an admin can read them with app.table.find and kept: true. To restore them, create the app again with app.custom.create, the same ID and the same tables, then run app.table.restore with draft: true.`,
  };
}

interface Discarded {
  readonly app: App;
  readonly published: boolean;
  readonly draft: DraftBody | undefined;
  /** The store's version once the draft was dropped. */
  readonly version: number;
}

/**
 * Sets a discarded draft's records aside and clears its preferences. When that fails the draft comes
 * back, so its records never wait for whoever next uses the ID.
 */
export async function keepDiscarded(
  context: Context,
  { app, published, draft, version }: Discarded,
): Promise<DiscardedRecords | undefined> {
  if (context.customState === undefined) {
    return undefined;
  }
  const now = context.now();
  try {
    const { kept } = await context.customState.settleDraft({
      appId: app.id,
      copy: [],
      at: now.toISOString(),
      // No app is left to say who may see them.
      keptFor: published ? undefined : (app.owner ?? context.person.email),
    });
    return discardedRecords(kept, now, published);
  } catch (error) {
    await storeOf(context.drafts).update(app.id, version, draft ?? null);
    throw error;
  }
}
