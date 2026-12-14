// Writes and rolls back changes to a client repo. The caller holds its write lock.
import { mkdir, open, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { ifMissing } from "./files.ts";
import { commitFiles, git, withCleanIndex } from "./git.ts";

/** The file's previous and next contents, relative to the repo. */
export interface FileChange {
  readonly file: string;
  readonly before: string | undefined;
  readonly text: string | undefined;
}

/** Applies the prepared changes under the caller's lock and commits them when in a git repo. */
export async function applyRepoChanges(
  context: Pick<Context, "repoDir" | "person">,
  changes: readonly FileChange[],
  message: string,
  gitRoot: boolean,
  requireClean: boolean,
): Promise<void> {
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
    await save();
  }
  for (const change of changes.filter((each) => each.text === undefined)) {
    await removeEmptyFolder(context.repoDir, change.file);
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
