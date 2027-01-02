// Writes and rolls back changes to a client repo. The caller holds its write lock.
import { mkdir, open, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { CommandError, ifMissing } from "../errors.ts";
import { commitFiles, git, neverCommitted, withCleanIndex } from "./git.ts";

/** The file's previous and next contents, relative to the repo. */
export interface FileChange {
  readonly file: string;
  readonly before: string | undefined;
  readonly text: string | undefined;
}

/** The client repo a change is for, and the person it is committed as. */
interface ChangeBy {
  readonly repoDir: string;
  readonly person: { readonly email: string };
}

/** Refuses a path that could leave its folder, whoever named the file. */
function requireInside(file: string): void {
  if (isAbsolute(file) || file.split(/[\\/]/u).includes("..")) {
    throw new CommandError("invalid_input", `Dipper can't write ${file}: it leaves its folder.`);
  }
}

/** Applies the prepared changes under the caller's lock and commits them when in a git repo. */
export async function applyRepoChanges(
  context: ChangeBy,
  changes: readonly FileChange[],
  message: string,
  gitRoot: boolean,
  requireClean: boolean,
): Promise<void> {
  for (const { file } of changes) {
    requireInside(file);
  }
  async function save(index?: string) {
    await writeAllOrUndo(context.repoDir, changes);
    if (gitRoot) {
      await commitAllOrUndo(context, changes, message, index);
    }
  }
  if (gitRoot && requireClean) {
    await withCleanIndex(
      context.repoDir,
      changes.map((each) => each.file),
      save,
    );
  } else {
    if (gitRoot) {
      await commitBeforeRemoval(context, changes);
    }
    await save();
  }
  for (const change of changes.filter((each) => each.text === undefined)) {
    await removeEmptyFolder(context.repoDir, change.file);
  }
}

/**
 * Commits each file the change removes that git never had, such as an app copied in by hand. Git
 * can't commit the removal of a file it never had, and a removed file can be brought back.
 */
async function commitBeforeRemoval(
  context: ChangeBy,
  changes: readonly FileChange[],
): Promise<void> {
  const removed = changes.filter((change) => change.text === undefined);
  const files = await neverCommitted(
    context.repoDir,
    removed.map((change) => change.file),
  );
  if (files.length > 0) {
    const kept = removed.filter((change) => files.includes(change.file));
    await commitAllOrUndo(context, kept, `Keep ${files.join(", ")} before its removal`);
  }
}

async function restoreFile(path: string, before: string | undefined): Promise<void> {
  if (before === undefined) {
    await unlink(path).catch(ifMissing(undefined));
  } else {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, before);
  }
}

/** Removes the folders the file leaves empty. One at the top, such as apps/, goes only with its own last file. */
async function removeEmptyFolder(repoDir: string, file: string): Promise<void> {
  const folder = dirname(file);
  if (folder === ".") {
    return;
  }
  if ((await removedOrGone(join(repoDir, folder))) && dirname(dirname(folder)) !== ".") {
    await removeEmptyFolder(repoDir, folder);
  }
}

/** Removes the folder when it is empty. False when something in it keeps it. */
async function removedOrGone(folder: string): Promise<boolean> {
  try {
    await rmdir(folder);
    return true;
  } catch (error) {
    // Other files in the folder keep it, and dipper validate reports them. Another file the change
    // removed from the same folder took it already.
    if (error instanceof Error && "code" in error) {
      if (error.code === "ENOENT") {
        return true;
      }
      if (error.code === "ENOTEMPTY") {
        return false;
      }
    }
    throw error;
  }
}

type Undo = () => Promise<void>;

/** Records only changes made under this lock, including a file truncated by open before a failed write. */
async function put(repoDir: string, change: FileChange, undo: Undo[]): Promise<void> {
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

async function writeAllOrUndo(repoDir: string, changes: readonly FileChange[]): Promise<void> {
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
 * Commits the files as one commit by the person. Puts them all back as they were if git refuses,
 * removing a file that didn't exist and a folder made for it: the lock is still held, so what they
 * were is this change's own starting point.
 */
async function commitAllOrUndo(
  context: ChangeBy,
  changes: readonly FileChange[],
  message: string,
  index?: string,
): Promise<void> {
  const { repoDir, person } = context;
  const files = changes.map((change) => change.file);
  try {
    await commitFiles(repoDir, files, { author: person.email, message, index });
  } catch (error) {
    for (const { file, before } of changes) {
      await restoreFile(join(repoDir, file), before);
      if (before === undefined) {
        await removeEmptyFolder(repoDir, file);
        if (index !== undefined) {
          continue; // The temporary index, including its intent-to-add, will be discarded.
        }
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
