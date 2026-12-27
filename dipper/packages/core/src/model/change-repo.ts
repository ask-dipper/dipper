// Applies client-repo edits after checking model impact, then commits them as the person
// (concept/edit-lifecycle.md).
import type { Person } from "../access/access.ts";
import { refuseSharedValues } from "../access/edit.ts";
import type { Context } from "../command.ts";
import { compileAhead } from "../cube/compile-ahead.ts";
import { CommandError } from "../errors.ts";
import { isCubeFile, withMemberIds } from "./subject-ids.ts";
import { refuseBrokenViews } from "./view-check.ts";
import { applyRepoChanges, type FileChange } from "../repo/change.ts";
import { repoText, type RepoChange } from "../repo/files.ts";
import { withWriteLock, type Held } from "../repo/lock.ts";

/**
 * What a change makes of the file: its new text, or undefined to remove it, the commit's one
 * line, and what to return.
 */
export interface Edited<T> {
  readonly text: string | undefined;
  readonly message: string;
  readonly result: T;
  /** Reject pending edits to the affected files, including edits staged during planning. */
  readonly requireClean?: boolean;
  /** Only model.rename and explicit subject initialization supply their own identity mapping. */
  readonly preserveMemberIds?: boolean;
  /**
   * Other files the change writes in the same commit, each with its new text, or undefined to
   * remove it: a metric's publish removes the term the metric replaces.
   */
  readonly also?: readonly RepoChange[];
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
  afterWrite?: (held: Held) => void | Promise<void>,
): Promise<T> {
  return withRepoChange(context, async (change, held) => {
    const result = await change(file, edit);
    await afterWrite?.(held);
    return result;
  });
}

export type ChangeFile = <T>(
  file: string,
  edit: (before: string | undefined) => Edited<T> | Promise<Edited<T>>,
) => Promise<T>;

function identifyAdditions(change: FileChange): FileChange {
  const { file, text, before } = change;
  if (text === undefined || text === before || !isCubeFile(file)) {
    return change;
  }
  return { ...change, text: withMemberIds(file, text, before ?? "") };
}

/** Holds the write lock while the caller discovers the files to edit and commits the change. */
export async function withRepoChange<T>(
  context: Context,
  prepare: (change: ChangeFile, held: Held) => Promise<T>,
): Promise<T> {
  const written: string[] = [];
  const done = await withWriteLock(
    context.repoDir,
    async (held) =>
      prepare(async (file, edit) => {
        const before = await repoText(context.repoDir, file);
        if (file === "access.yaml" && before !== undefined) {
          refuseSharedValues(before);
        }
        const {
          text,
          message,
          result,
          also = [],
          requireClean = false,
          preserveMemberIds,
        } = await edit(before);
        const others = await Promise.all(
          also.map(async (other) => ({
            ...other,
            before: await repoText(context.repoDir, other.file),
          })),
        );
        // Allocate once, after the checked and locked plans agree, including batch and companion files.
        const changes = [{ file, before, text }, ...others]
          .map((change) => (preserveMemberIds === true ? change : identifyAdditions(change)))
          .filter((change) => change.text !== change.before);
        if (changes.length === 0) {
          return result;
        }
        for (const change of changes) {
          if (change.file === "access.yaml" && change.before !== undefined) {
            refuseSharedValues(change.before);
          }
        }
        await refuseBrokenViews(
          context.repoDir,
          new Map(changes.map((change) => [change.file, change.text])),
        );
        await applyRepoChanges(context, changes, message, held.gitRoot, requireClean);
        written.push(...changes.map((change) => change.file));
        return result;
      }, held),
    { signal: context.signal },
  );
  if (written.some((file) => file.startsWith("model/"))) {
    void compileAhead(context, context.cube);
  }
  return done;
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

/** Removes one file and commits it. `gone` is the refusal when it isn't there, and `check` may refuse. */
export async function removeRepoFile(
  context: Context,
  file: string,
  message: string,
  gone: () => CommandError,
  check?: () => Promise<void>,
): Promise<{ file: string }> {
  return changeRepoFile(context, file, async (before) => {
    if (before === undefined) {
      throw gone();
    }
    await check?.();
    return { text: undefined, message, result: { file } };
  });
}
