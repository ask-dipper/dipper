// A publish marks the draft before it writes. A crash can leave the marker either side of the commit.
import type { Context } from "../../command.ts";
import { stale, storeOf, type Stored } from "../../drafts/store.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { repoText } from "../../repo/files.ts";
import { withWriteLock } from "../../repo/lock.ts";
import { sameCode, type CodeFiles } from "../components/code.ts";
import { codeHash, readCode } from "../components/files.ts";
import { readCustomFiles } from "../custom/files.ts";
import { appFile } from "../files.ts";
import type { AppDraftStore, DraftBody } from "./schema.ts";

interface Opened {
  readonly stored: Stored<DraftBody>;
}

const changesOf = (draft: DraftBody) => draft.custom?.changes ?? draft.entries;

/** Record the planned commit so the next editor can finish an interrupted publish. */
export function publishMarker(
  draft: DraftBody,
  text: string,
  code?: CodeFiles,
): NonNullable<DraftBody["sent"]> {
  return {
    hash: hashOf(text),
    entries: changesOf(draft).map(({ id }) => id),
    ...(code === undefined ? {} : { code: codeHash(code) }),
  };
}

/** The commit succeeded. A failure to clear the draft is a warning to the editor. */
export async function releaseDraft(
  store: AppDraftStore,
  id: string,
  version: number,
): Promise<string | undefined> {
  try {
    const cleared = await store.update(id, version, null);
    return cleared === undefined ? "Published, but the draft remains." : undefined;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return `Published, but the draft remains: ${error.message}`;
  }
}

function sameChanges(draft: DraftBody, entries: readonly string[]): boolean {
  const changes = changesOf(draft);
  return (
    entries.length === changes.length && changes.every(({ id }, index) => entries[index] === id)
  );
}

/** The published app must contain the exact changes the draft still holds. */
async function committed(repoDir: string, draft: DraftBody): Promise<boolean> {
  const { app, sent, custom } = draft;
  if (!sent) {
    return false;
  }
  const text = await repoText(repoDir, appFile(app));
  if (text === undefined || sent.hash !== hashOf(text)) {
    return false;
  }
  if (custom) {
    if (!sameCode(custom.files, await readCustomFiles(repoDir, app))) {
      return false;
    }
    // Earlier custom publishes recorded no change ids. Require the working manifest to match too.
    if (sent.entries.length === 0) {
      return custom.appYaml === text;
    }
  } else if (sent.code !== undefined && sent.code !== codeHash(await readCode(repoDir, app))) {
    return false;
  }
  return sameChanges(draft, sent.entries);
}

/** Caller holds the write lock. Never clear a newer draft or its scratch data. */
async function recover<T extends Opened>(context: Context, id: string, opened: T): Promise<T> {
  const { draft, version } = opened.stored;
  if (!draft || draft.app !== id || !(await committed(context.repoDir, draft))) {
    return opened;
  }
  const updated = await storeOf(context.drafts).update(id, version, null);
  if (updated === undefined) {
    throw stale(id);
  }
  if (draft.custom) {
    await context.customState?.clearDraftScope(id);
  }
  return { ...opened, stored: { version: updated, draft: undefined } };
}

/** Only take the write lock on an interrupted publish. Reopen under it to recheck access and version. */
export async function withDraftRecovery<T extends Opened>(
  context: Context,
  id: string,
  read: () => Promise<T>,
  held = false,
): Promise<T> {
  const opened = await read();
  if (!opened.stored.draft?.sent) {
    return opened;
  }
  if (held) {
    return recover(context, id, opened);
  }
  return withWriteLock(context.repoDir, async () => recover(context, id, await read()), {
    signal: context.signal,
  });
}

/** The remaining draft and revision for an editor opening a published app. */
export async function publishedDraft(
  context: Context,
  id: string,
): Promise<Stored<DraftBody> | undefined> {
  const store = context.drafts;
  if (!store) {
    return undefined;
  }
  const opened = await withDraftRecovery(context, id, async () => ({
    stored: await store.get(id),
  }));
  return opened.stored;
}
