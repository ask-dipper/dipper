// Changing an app's shared draft. Each change reads the draft, works out the next one, and writes
// it over the version it read, under the client repo's write lock (held.ts).
import { randomUUID } from "node:crypto";
import { withAuthor } from "../apps/ops/callouts.ts";
import type { AppOp } from "../apps/ops/schema.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeStored } from "./held.ts";
import { draftsOf, openHeld, type Opened } from "./open.ts";
import { hashOf, replayWith } from "./replay.ts";
import type { DraftBody, DraftEntry } from "./schema.ts";
import { isVersion, stale } from "./store.ts";

/** The next draft, or null to delete it. */
export type Next = (draft: DraftBody, opened: Opened) => DraftBody | null;

/** A new draft of a published app, started from the file as it is. */
function started(context: Context, text: string, id: string): DraftBody {
  const now = context.now().toISOString();
  return {
    app: id,
    base: { text, hash: hashOf(text) },
    entries: [],
    createdAt: now,
    createdBy: context.person.email,
    updatedAt: now,
  };
}

/**
 * A draft with no changes left moves onto the newer published file, so it can't replace what
 * changed there (concept/edit-lifecycle.md#drift).
 */
function caughtUp(draft: DraftBody, text: string): DraftBody {
  return draft.entries.length > 0 || draft.base.hash === null || draft.base.hash === hashOf(text)
    ? draft
    : { ...draft, base: { text, hash: hashOf(text) } };
}

/** The draft as the change starts from it, made when the app has none yet. */
function current(context: Context, opened: Opened, id: string): DraftBody | undefined {
  const { draft } = opened.stored;
  if (opened.text === undefined) {
    return draft;
  }
  return draft === undefined ? started(context, opened.text, id) : caughtUp(draft, opened.text);
}

/**
 * Changes the draft of an app the person may edit, and returns the draft's new version. With
 * `expected`, the version the caller read, a draft that changed since is a conflict. It runs under
 * the client repo's write lock, as every draft change does (held.ts).
 */
export async function changeDraft(
  context: Context,
  id: string,
  next: Next,
  expected?: number,
): Promise<number> {
  return changeStored(context, id, async () => {
    const opened = await openHeld(context, id, { change: true });
    if (expected !== undefined && !isVersion(opened.stored, expected)) {
      throw stale(id);
    }
    const draft = current(context, opened, id);
    if (draft === undefined) {
      throw new CommandError("not_found", `There is no app ${id}.`);
    }
    return draftsOf(context).update(id, opened.stored.version, next(draft, opened));
  });
}

/** The ops as changes the person made now. */
export function entriesOf(context: Context, ops: readonly AppOp[]): DraftEntry[] {
  const at = context.now().toISOString();
  const by = context.person.email;
  return ops.map((op) => ({ kind: "op", id: randomUUID(), by, at, op: withAuthor(op, by) }));
}

/**
 * The draft with more changes, which must each apply after the ones before. Throws, keeping none
 * of them, when one doesn't.
 */
export function withEntries(
  context: Context,
  draft: DraftBody,
  entries: readonly DraftEntry[],
): DraftBody {
  replayWith(draft.base.text, draft.entries, entries, context.weekStart);
  return {
    ...draft,
    entries: [...draft.entries, ...entries],
    updatedAt: context.now().toISOString(),
  };
}
