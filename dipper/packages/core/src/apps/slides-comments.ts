// A slide deck's comments, kept in Dipper's database (concept/slides.md#review-comments), so they
// change without changing the deck.
import Type from "typebox";
import { Value } from "typebox/value";
import { SlideCommentThread } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withWriteLock } from "../repo/lock.ts";
import { keepDeckValue, readDeckValue } from "./slides-store.ts";

const Threads = Type.Array(SlideCommentThread);
const KEY = "comments";

/** The deck's comment threads. Throws when what is kept isn't that, so no change writes over it. */
export async function readSlideComments(
  context: Pick<Context, "customState">,
  appId: string,
): Promise<SlideCommentThread[]> {
  const kept = await readDeckValue(context, appId, KEY);
  if (kept === null) {
    return [];
  }
  if (!Value.Check(Threads, kept)) {
    throw new CommandError("invalid_file", `The comments of ${appId} can't be read.`);
  }
  return kept;
}

type Keeps = Pick<Context, "customState" | "now" | "repoDir" | "signal">;

/** Changes the threads as they are now, one change at a time, so two people never undo each other. */
export async function changeSlideComments(
  context: Keeps,
  appId: string,
  change: (threads: readonly SlideCommentThread[]) => SlideCommentThread[],
): Promise<SlideCommentThread[]> {
  return withWriteLock(
    context.repoDir,
    async () => {
      const threads = change(await readSlideComments(context, appId));
      await keepDeckValue(context, appId, KEY, threads);
      return threads;
    },
    { signal: context.signal },
  );
}

/** Changes one thread. Throws not_found when the deck has none with the id. */
export async function changeSlideThread(
  context: Keeps,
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
