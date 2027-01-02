// Which comment threads hold something the person hasn't seen (concept/slides.md). Kept for each
// person as the newest message they saw of each thread.
import Type from "typebox";
import { Value } from "typebox/value";
import type { CommentMessage, SlideCommentThread } from "@dipper/contracts";
import { personKey, personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { keepDeckValue, readDeckValue } from "./slides-store.ts";

const Seen = Type.Record(Type.String(), Type.String());
const KEY = "comments-seen";

async function seenBy(context: Context, appId: string): Promise<Record<string, string>> {
  const kept = await readDeckValue(context, appId, KEY, personOf(context));
  return Value.Check(Seen, kept) ? kept : {};
}

/** Whether someone else said it. What Dipper says for the person is news to them too. */
const fromOthers = ({ author, role }: CommentMessage, person: string): boolean =>
  role === "dipper" || personKey(author) !== person;

/** The ids of the open threads with a message from someone else that the person hasn't seen. */
export async function unreadThreads(
  context: Context,
  appId: string,
  threads: readonly SlideCommentThread[],
): Promise<string[]> {
  const seen = await seenBy(context, appId);
  const person = personOf(context);
  return threads
    .filter(({ id, status, messages }) => {
      const upTo = seen[id] ?? "";
      return (
        status === "open" && messages.some((each) => each.at > upTo && fromOthers(each, person))
      );
    })
    .map(({ id }) => id);
}

/** Marks the thread seen up to its newest message, and forgets the threads that are gone. */
export async function seeThread(
  context: Context,
  appId: string,
  id: string,
  threads: readonly SlideCommentThread[],
): Promise<void> {
  const seen = await seenBy(context, appId);
  const next = Object.fromEntries(
    threads.flatMap((thread) => {
      const at = thread.id === id ? thread.messages.at(-1)?.at : seen[thread.id];
      return at === undefined ? [] : [[thread.id, at]];
    }),
  );
  await keepDeckValue(context, appId, KEY, next, personOf(context));
}
