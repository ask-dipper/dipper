// Writes and rolls back changes to a client repo. The caller holds its write lock.
import { mkdir, rmdir, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { ifMissing } from "./files.ts";
import { commitFiles, git, uncommittedFiles, withCleanIndex } from "./git.ts";
import { overwriteFile, replaceFile } from "./replace.ts";

/** The file's previous and next contents, relative to the repo. */
export interface FileChange {
  readonly file: string;
  readonly before: string | undefined;
  readonly text: string | undefined;
}

/** Refuses a path that could leave its folder, whoever named the file. */
function requireInside(file: string): void {
  if (isAbsolute(file) || file.split(/[\\/]/u).includes("..")) {
    throw new CommandError("invalid_input", `Dipper can't write ${file}: it leaves its folder.`);
  }
}

/** Refuses to remove a file no commit holds: git couldn't record it, or bring the file back. */
async function requireCommitted(repoDir: string, changes: readonly FileChange[]): Promise<void> {
  const removed = changes.filter((each) => each.text === undefined).map((each) => each.file);
  const never = await uncommittedFiles(repoDir, removed);
  if (never.length > 0) {
    const [has, it] = never.length === 1 ? ["has", "it"] : ["have", "them"];
    throw new CommandError(
      "conflict",
      `${never.join(" and ")} ${has} never been committed to git, so Dipper can't remove ${it}: nothing could bring ${it} back. Commit ${it} first, then try again.`,
    );
  }
}

/** Applies the prepared changes under the caller's lock and commits them when in a git repo. */
export async function applyRepoChanges(
  context: Pick<Context, "repoDir" | "person">,
  changes: readonly FileChange[],
  message: string,
  gitRoot: boolean,
  requireClean: boolean,
): Promise<void> {
  for (const { file } of changes) {
    requireInside(file);
  }
  if (gitRoot) {
    await requireCommitted(context.repoDir, changes);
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
    await save();
  }
  for (const change of changes.filter((each) => each.text === undefined)) {
    await removeEmptyFolder(context.repoDir, change.file);
  }
}

/**
 * Whether the file is written in place. Dagster's containers mount client.yaml as a single file,
 * and would keep the old one if a new file were renamed over it.
 */
const inPlace = (file: string): boolean => file === CLIENT_YAML;

async function restoreFile(
  repoDir: string,
  { file, before }: Pick<FileChange, "file" | "before">,
): Promise<void> {
  const path = join(repoDir, file);
  if (before === undefined) {
    await unlink(path).catch(ifMissing(undefined));
  } else {
    await mkdir(dirname(path), { recursive: true });
    await (inPlace(file) ? overwriteFile(path, before) : replaceFile(path, before));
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

/** Records only changes made under this lock: a write that fails leaves the file as it was. */
async function put(repoDir: string, change: FileChange, undo: Undo[]): Promise<void> {
  const path = join(repoDir, change.file);
  const restore = async () => restoreFile(repoDir, change);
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
  if (inPlace(change.file)) {
    undo.push(restore); // First, since a write in place can fail halfway through the file.
    await overwriteFile(path, change.text);
  } else {
    await replaceFile(path, change.text);
    undo.push(restore);
  }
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
      await restoreFile(repoDir, { file, before });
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
