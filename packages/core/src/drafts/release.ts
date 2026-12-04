// Publish, for an app or a hub (concept/edit-lifecycle.md): note on the draft what is sent, write
// the file and commit it, then delete the draft. A draft that couldn't be deleted is told by that
// note the next time it opens. All of it runs under the client repo's write lock, as every change
// to a draft does (held.ts), so no change lands on the draft meanwhile.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withWriteLock } from "../repo/lock.ts";
import { commitOrUndo } from "../repo/change.ts";
import { hashOf } from "./replay.ts";
import type { Sent } from "./schema.ts";
import { stale, type Store, type Stored } from "./store.ts";

/** What publish writes: the file's new text, what was there, and the commit message. */
interface Written {
  readonly text: string;
  readonly before: string | undefined;
  readonly message: string;
}

/** Writes the file and commits it, putting back what was there if git refuses. The draft stays. */
async function writePublished(
  context: Context,
  file: string,
  change: Written,
  gitRoot: boolean,
): Promise<void> {
  const path = join(context.repoDir, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, change.text);
  if (gitRoot) {
    await commitOrUndo(context, file, change.message, change.before);
  }
}

/** What publish needs of a draft: its changes, and the note of the last publish. */
interface Sendable {
  readonly entries: readonly { readonly id: string }[];
  readonly sent?: Sent;
}

/**
 * Whether a publish that committed left this draft behind: the published file is the one that
 * publish wrote, and the draft still holds exactly the changes it sent.
 */
export function wasSent(draft: Sendable | undefined, text: string | undefined): boolean {
  const sent = draft?.sent;
  if (draft === undefined || sent === undefined || text === undefined) {
    return false;
  }
  return (
    sent.hash === hashOf(text) &&
    sent.entries.length === draft.entries.length &&
    draft.entries.every((entry) => sent.entries.includes(entry.id))
  );
}

/** The store's answer to a write the write lock covers: the new version. */
function written(version: number | undefined, id: string): number {
  if (version === undefined) {
    throw stale(id);
  }
  return version;
}

/**
 * The stored draft, deleted when the published file already holds it: a publish that committed
 * but couldn't clear its draft left it, and noted so on it. The caller holds the write lock.
 */
export async function unlessSent<B extends Sendable>(
  store: Store<B>,
  id: string,
  stored: Stored<B>,
  text: string | undefined,
): Promise<Stored<B>> {
  if (!wasSent(stored.draft, text)) {
    return stored;
  }
  const version = written(await store.update(id, stored.version, null), id);
  return { version, draft: undefined };
}

/** A draft opened to publish, and what it makes. */
export interface Ready<B extends Sendable, T> {
  readonly store: Store<B>;
  readonly id: string;
  readonly version: number;
  readonly draft: B;
  /** The file to write, such as apps/sales/app.yaml. */
  readonly file: string;
  /** The file's text as published, or undefined when it never was. */
  readonly before: string | undefined;
  /** The app or hub the draft makes, or undefined when it doesn't check. */
  readonly made: T | undefined;
  readonly problems: readonly string[];
  readonly text: (made: T) => string;
  readonly message: (made: T) => string;
}

/** What publish did. A warning says the draft couldn't be cleared. */
export interface Published<T> {
  readonly made: T;
  readonly message: string;
  readonly warning?: string;
}

/**
 * Notes on the draft which changes this publish sends and the file it writes, so a draft the
 * publish can't delete afterwards is deleted the next time it opens. Returns its new version.
 */
async function markSent<B extends Sendable>(
  ready: Pick<Ready<B, unknown>, "store" | "id" | "version" | "draft">,
  text: string,
): Promise<number> {
  const { store, id, version, draft } = ready;
  const sent = { hash: hashOf(text), entries: draft.entries.map((entry) => entry.id) };
  return written(await store.update(id, version, { ...draft, sent }), id);
}

/** Deletes the published draft. Returns a warning when it couldn't be. */
async function release<B>(
  store: Store<B>,
  id: string,
  version: number,
): Promise<string | undefined> {
  try {
    written(await store.update(id, version, null), id);
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return `Published, but the draft remains: ${error.message}`;
  }
  return undefined;
}

/**
 * Publishes the draft `open` reads: writes its file and commits it as the person, unless the file
 * already says the same, then deletes the draft. Changes to the client repo run one at a time, and
 * `open` runs among them, so the draft it reads is the one published. A draft with problems isn't
 * published.
 */
export async function publishWith<B extends Sendable, T>(
  context: Context,
  open: () => Promise<Ready<B, T>>,
): Promise<Published<T>> {
  return withWriteLock(
    context.repoDir,
    async ({ gitRoot }) => {
      const ready = await open();
      const { made, problems, before } = ready;
      if (made === undefined || problems.length > 0) {
        throw new CommandError(
          "invalid_input",
          `The draft can't be published: ${problems.join(" ")}`,
        );
      }
      const text = ready.text(made);
      const message = ready.message(made);
      const marked = await markSent(ready, text);
      if (text !== before) {
        await writePublished(context, ready.file, { text, before, message }, gitRoot);
      }
      const warning = await release(ready.store, ready.id, marked);
      return warning === undefined ? { made, message } : { made, message, warning };
    },
    { signal: context.signal },
  );
}
