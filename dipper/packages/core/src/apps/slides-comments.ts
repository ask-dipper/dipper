// Where a slide deck's comments are kept: beside its app.yaml, and outside the file's own changes.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { SlideCommentThread } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { parsedJson } from "../json.ts";
import { withWriteLock } from "../repo/lock.ts";
import { strict } from "../strict.ts";

const CommentsFile = Type.Object({ threads: Type.Array(SlideCommentThread) }, strict);

function commentsPath(repoDir: string, appId: string): string {
  return join(repoDir, "apps", appId, "slide-comments.json");
}

/** The deck's comment threads. Throws when the file isn't one, so no change writes over it. */
export async function readSlideComments(
  repoDir: string,
  appId: string,
): Promise<SlideCommentThread[]> {
  const raw = await readFile(commentsPath(repoDir, appId), "utf8").catch(ifMissing(undefined));
  if (raw === undefined) {
    return [];
  }
  const parsed = parsedJson(raw);
  if (!Value.Check(CommentsFile, parsed)) {
    throw new CommandError("invalid_file", `The comments file of ${appId} can't be read.`);
  }
  return parsed.threads;
}

/** Changes the threads as they are now, one change at a time, so two people never undo each other. */
export async function changeSlideComments(
  { repoDir, signal }: Pick<Context, "repoDir" | "signal">,
  appId: string,
  change: (threads: readonly SlideCommentThread[]) => SlideCommentThread[],
): Promise<SlideCommentThread[]> {
  return withWriteLock(
    repoDir,
    async () => {
      const threads = change(await readSlideComments(repoDir, appId));
      const target = commentsPath(repoDir, appId);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, `${JSON.stringify({ threads }, null, 2)}\n`, "utf8");
      return threads;
    },
    { signal },
  );
}

/** Changes one thread. Throws not_found when the deck has none with the id. */
export async function changeSlideThread(
  context: Pick<Context, "repoDir" | "signal">,
  appId: string,
  id: string,
  change: (thread: SlideCommentThread) => SlideCommentThread,
): Promise<SlideCommentThread[]> {
  return changeSlideComments(context, appId, (threads) => {
    if (!threads.some((thread) => thread.id === id)) {
      throw new CommandError("not_found", `The deck has no comment thread ${id}.`);
    }
    return threads.map((thread) => (thread.id === id ? change(thread) : thread));
  });
}

/** Clears the comments of a deck that is gone, so a later one of its id never shows them. */
export async function forgetSlideComments(repoDir: string, appId: string): Promise<void> {
  await rm(commentsPath(repoDir, appId), { force: true });
}
