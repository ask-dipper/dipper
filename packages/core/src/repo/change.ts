// A change to one file in the client repo, made under the repo's write lock and committed as the
// person like a publish (concept/edit-lifecycle.md). Apps, events, context.md, and skills change
// this way.
import { mkdir, open, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { commitFiles, git } from "./git.ts";
import { withWriteLock, type Held } from "./lock.ts";
import type { Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { ifMissing } from "./files.ts";
import { refuseBrokenViews } from "../model/view-check.ts";

/**
 * What a change makes of the file: its new text, or undefined to remove it, the commit's one
 * line, and what to return.
 */
export interface Edited<T> {
  readonly text: string | undefined;
  readonly message: string;
  readonly result: T;
  /**
   * Other files the change writes in the same commit, each with its new text, or undefined to
   * remove it: a metric's publish removes the term the metric replaces.
   */
  readonly also?: readonly { readonly file: string; readonly text: string | undefined }[];
}

/** One file of a change: what it held, and what it holds after. */
interface Change {
  readonly file: string;
  readonly before: string | undefined;
  readonly text: string | undefined;
}

/**
 * Reads the file, undefined when it is missing, and hands it to `edit`, which throws to refuse
 * the change. Writes what `edit` returns and, where the client repo is its own git repo, commits
 * it as the person. A new file gets its folder made; a removed file takes its folder with it when
 * nothing else is left there. A change that alters nothing writes and commits nothing. Changes to
 * one client repo run one at a time, so each reads the file the one before it left. After a
 * successful edit, including one with no file changes, `afterWrite` runs with the lock still held.
 */
export async function changeRepoFile<T>(
  context: Context,
  file: string,
  edit: (before: string | undefined) => Edited<T> | Promise<Edited<T>>,
  afterWrite?: (held: Held) => Promise<void>,
): Promise<T> {
  return withRepoChange(context, async (change, held) => {
    const result = await change(file, edit);
    await afterWrite?.(held);
    return result;
  });
}

type ChangeFile = <T>(
  file: string,
  edit: (before: string | undefined) => Edited<T> | Promise<Edited<T>>,
) => Promise<T>;

/** Holds the write lock while the caller discovers the files to edit and commits the change. */
export async function withRepoChange<T>(
  context: Context,
  prepare: (change: ChangeFile, held: Held) => Promise<T>,
): Promise<T> {
  return withWriteLock(
    context.repoDir,
    async (held) =>
      prepare(async (file, edit) => {
        const read = async (each: string): Promise<string | undefined> =>
          readFile(join(context.repoDir, each), "utf8").catch(ifMissing(undefined));
        const before = await read(file);
        const { text, message, result, also = [] } = await edit(before);
        const others = await Promise.all(
          also.map(async (other) => ({ ...other, before: await read(other.file) })),
        );
        const changes = [{ file, before, text }, ...others].filter(
          (change) => change.text !== change.before,
        );
        if (changes.length === 0) {
          return result;
        }
        await refuseBrokenViews(
          context.repoDir,
          new Map(changes.map((change) => [change.file, change.text])),
        );
        await writeAllOrUndo(context.repoDir, changes);
        if (held.gitRoot) {
          await commitAllOrUndo(context, changes, message);
        }
        for (const change of changes.filter((each) => each.text === undefined)) {
          await removeEmptyFolder(context.repoDir, change.file);
        }
        return result;
      }, held),
    { signal: context.signal },
  );
}

/** What `removeById` needs to know about one kind of item in a repo file. */
export interface Removal<T> {
  readonly file: string;
  /** What the item is called in messages, such as "event". */
  readonly kind: string;
  readonly itemsIn: (text: string | undefined) => T[];
  readonly drop: (text: string, id: string) => string;
  /** Items the person may not see read as missing. Everything is visible when left out. */
  readonly visible?: (person: Person, item: T) => boolean;
}

/** Removes the item with this id from the file and commits it. Throws not_found when missing. */
export async function removeById<T extends { id: string; title: string }>(
  context: Context,
  id: string,
  removal: Removal<T>,
): Promise<T> {
  const { file, kind, itemsIn, drop, visible = () => true } = removal;
  return changeRepoFile(context, file, (before) => {
    const removed = itemsIn(before).find((item) => item.id === id);
    if (before === undefined || removed === undefined || !visible(context.person, removed)) {
      throw new CommandError("not_found", `There is no ${kind} ${id}.`);
    }
    return {
      text: drop(before, id),
      message: `Remove ${kind} "${removed.title}"`,
      result: removed,
    };
  });
}

async function restoreFile(path: string, before: string | undefined): Promise<void> {
  if (before === undefined) {
    await unlink(path).catch(ifMissing(undefined));
  } else {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, before);
  }
}

/** Removes the file's folder if it is empty, unless that is the client repo itself. */
async function removeEmptyFolder(repoDir: string, file: string): Promise<void> {
  const folder = dirname(file);
  if (folder === ".") {
    return;
  }
  try {
    await rmdir(join(repoDir, folder));
  } catch (error) {
    // Other files in the folder keep it, and dipper validate reports them. Another file the change
    // removed from the same folder took it already.
    const kept = ["ENOTEMPTY", "ENOENT"];
    if (!(error instanceof Error && "code" in error && kept.includes(String(error.code)))) {
      throw error;
    }
  }
}

type Undo = () => Promise<void>;

/** Records only changes made under this lock, including a file truncated by open before a failed write. */
async function put(repoDir: string, change: Change, undo: Undo[]): Promise<void> {
  const path = join(repoDir, change.file);
  const restore = async () => restoreFile(path, change.before);
  if (change.text === undefined) {
    await unlink(path);
    undo.push(restore);
    return;
  }

  const folder = dirname(path);
  const firstCreated = await mkdir(folder, { recursive: true });
  if (firstCreated !== undefined) {
    undo.push(async () => {
      for (let each = folder; each !== firstCreated; each = dirname(each)) {
        await rmdir(each);
      }
      await rmdir(firstCreated);
    });
  }
  await using handle = await open(path, "w");
  undo.push(restore);
  await handle.writeFile(change.text);
}

async function writeAllOrUndo(repoDir: string, changes: readonly Change[]): Promise<void> {
  const undo: Undo[] = [];
  try {
    for (const change of changes) {
      await put(repoDir, change, undo);
    }
  } catch (error) {
    const failures: unknown[] = [];
    for (const restore of undo.reverse()) {
      try {
        await restore();
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError([error, ...failures], "Couldn't undo the failed repo write.", {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Commits the file as the person. Puts the file back as it was if git refuses, removing a file
 * that didn't exist and a folder made for it: the lock is still held, so what it was is this
 * change's own starting point.
 */
export async function commitOrUndo(
  context: Pick<Context, "repoDir" | "person">,
  file: string,
  message: string,
  before: string | undefined,
): Promise<void> {
  await commitAllOrUndo(context, [{ file, before, text: "" }], message);
}

/** Commits the files as one commit, as commitOrUndo commits one, and puts them all back if git refuses. */
async function commitAllOrUndo(
  context: Pick<Context, "repoDir" | "person">,
  changes: readonly Change[],
  message: string,
): Promise<void> {
  const { repoDir, person } = context;
  const files = changes.map((change) => change.file);
  try {
    await commitFiles(repoDir, files, { author: person.email, message });
  } catch (error) {
    for (const { file, before } of changes) {
      await restoreFile(join(repoDir, file), before);
      if (before === undefined) {
        await removeEmptyFolder(repoDir, file);
        // The commit marked the new file as to be added. Nothing is left to add.
        await git(repoDir, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", file]);
      }
    }
    throw new CommandError(
      "upstream",
      `Git couldn't commit the change to ${files.join(" and ")}, so Dipper undid it.`,
      { cause: error },
    );
  }
}
