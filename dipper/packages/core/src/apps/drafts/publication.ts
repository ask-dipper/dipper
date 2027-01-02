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
import type { DraftBody } from "./schema.ts";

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

/** Whether the publish deletes what the draft's previews saved. A notebook's results stay. */
const clearsPreview = ({ custom, sent }: DraftBody): boolean =>
  custom !== undefined || sent?.clearsPreview === true || sent?.copyRecords !== undefined;

/**
 * Clears the draft and what its previews saved, and returns the store's new version, or undefined
 * when the draft changed since. The marker stays until the preview data is gone, so the next editor
 * can retry it.
 */
async function clearDraft(
  context: Context,
  draft: DraftBody,
  version: number,
): Promise<number | undefined> {
  if (clearsPreview(draft)) {
    await context.customState?.clearDraftScope(draft.app);
  }
  return storeOf(context.drafts).update(draft.app, version, null);
}

interface DroppedDraft {
  readonly app: string;
  readonly draft: DraftBody | undefined;
  /** The store's version once the draft was dropped. */
  readonly version: number;
  /** Whether all the app stored goes, as for one never published, and not only its previews'. */
  readonly everything?: boolean;
}

/**
 * Deletes what a discarded draft's previews saved, or everything its app did. When that fails the
 * draft comes back, so none of it waits for whoever next uses the ID.
 */
export async function clearDiscarded(
  context: Context,
  { app, draft, version, everything = false }: DroppedDraft,
): Promise<void> {
  try {
    await (everything
      ? context.customState?.clearApp(app)
      : context.customState?.clearDraftScope(app));
  } catch (error) {
    await storeOf(context.drafts).update(app, version, draft ?? null);
    throw error;
  }
}

/** What a publish says once its commit is made. */
export interface Released {
  readonly warning?: string;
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
    const cleared = await clearDraft(context, draft, version);
    return cleared === undefined ? { warning: "Published, but the draft remains." } : {};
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
  const updated = await clearDraft(context, draft, version);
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
