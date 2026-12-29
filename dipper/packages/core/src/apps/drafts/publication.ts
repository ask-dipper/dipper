// A publish marks the draft before it writes. A crash can leave the marker either side of the commit.
import type { Context } from "../../command.ts";
import { stale, storeOf, type Stored } from "../../drafts/store.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { repoText } from "../../repo/files.ts";
import { git } from "../../repo/git.ts";
import { withWriteLock, type Held } from "../../repo/lock.ts";
import { sameCode, type CodeFiles } from "../components/code.ts";
import { codeHash, readCode } from "../components/files.ts";
import { readCustomFiles } from "../custom/files.ts";
import { appFile } from "../files.ts";
import { KEPT_RECORD_DAYS } from "../custom/draft-records.ts";
import type { DraftBody, PublishedRecords } from "./schema.ts";

export interface DraftOpenOptions {
  /** A change needs an unarchived app. */
  readonly change: boolean;
  /** Already inside this repo's write lock. */
  readonly held?: Held;
}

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

const DAY_MS = 24 * 60 * 60 * 1000;

/** Moves a custom app's draft records to where its publish said, or undefined when it had none. */
async function settleRecords(
  context: Context,
  { app, custom, sent }: DraftBody,
): Promise<PublishedRecords | undefined> {
  if (!custom || context.customState === undefined) {
    return undefined;
  }
  const now = context.now();
  const settled = await context.customState.settleDraft({
    appId: app,
    copy: sent?.copyRecords ?? [],
    at: now.toISOString(),
  });
  const copied = [...settled.copied];
  const kept = [...settled.kept];
  if (copied.length + kept.length === 0) {
    return undefined;
  }
  const until = new Date(now.getTime() + KEPT_RECORD_DAYS * DAY_MS).toISOString();
  return { copied, kept, ...(kept.length === 0 ? {} : { keptUntil: until }) };
}

interface Cleared {
  /** The store's new version, or undefined when the draft changed since. */
  readonly version: number | undefined;
  readonly records?: PublishedRecords;
}

/** Keep the marker until the draft's records are settled, so the next editor can retry it. */
async function clearDraft(context: Context, draft: DraftBody, version: number): Promise<Cleared> {
  const records = await settleRecords(context, draft);
  return {
    version: await storeOf(context.drafts).update(draft.app, version, null),
    ...(records === undefined ? {} : { records }),
  };
}

/** What a publish says once its commit is made. */
export interface Released {
  readonly warning?: string;
  readonly records?: PublishedRecords;
}

/**
 * Clears the draft as marked, after the commit succeeded. A failure to clear it is a warning to the
 * editor.
 */
export async function releaseDraft(
  context: Context,
  draft: DraftBody,
  version: number,
): Promise<Released> {
  try {
    const { version: cleared, ...settled } = await clearDraft(context, draft, version);
    return cleared === undefined
      ? { ...settled, warning: "Published, but the draft remains." }
      : settled;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return { warning: `Published, but the draft remains: ${error.message}` };
  }
}

function sameChanges(draft: DraftBody, entries: readonly string[]): boolean {
  const changes = changesOf(draft);
  return (
    entries.length === changes.length && changes.every(({ id }, index) => entries[index] === id)
  );
}

/** The published app must contain the exact changes the draft still holds. */
async function matchesFiles(repoDir: string, draft: DraftBody): Promise<boolean> {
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

/** A crash after the file writes can leave a matching package uncommitted. */
async function pendingCommit(repoDir: string, id: string): Promise<boolean> {
  const status = await git(repoDir, [
    "--no-optional-locks",
    "status",
    "--porcelain",
    "--untracked-files=normal",
    "--",
    `apps/${id}`,
  ]);
  return status !== "";
}

async function recover<T extends Opened>(
  context: Context,
  id: string,
  opened: T,
  held: Held,
): Promise<T> {
  const { draft, version } = opened.stored;
  if (!draft || draft.app !== id || !(await matchesFiles(context.repoDir, draft))) {
    return opened;
  }
  if (held.gitRoot && (await pendingCommit(context.repoDir, id))) {
    return opened;
  }
  const { version: updated } = await clearDraft(context, draft, version);
  if (updated === undefined) {
    throw stale(id);
  }
  return { ...opened, stored: { version: updated, draft: undefined } };
}

/** Only take the write lock on an interrupted publish. Reopen under it to recheck access and version. */
export async function withDraftRecovery<T extends Opened>(
  context: Context,
  id: string,
  read: () => Promise<T>,
  held?: Held,
): Promise<T> {
  const opened = await read();
  if (!opened.stored.draft?.sent) {
    return opened;
  }
  if (held) {
    return recover(context, id, opened, held);
  }
  return withWriteLock(context.repoDir, async (lock) => recover(context, id, await read(), lock), {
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
