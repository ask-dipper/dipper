// What the draft commands of apps and hubs share (concept/edit-lifecycle.md#app-drafts):
// the version a change was made against, and starting the draft of something new.
import Type, { type TArray, type TInteger, type TOptional, type TSchema } from "typebox";
import type { Context } from "../command.ts";
import type { Store } from "../drafts/store.ts";
import { CommandError } from "../errors.ts";
import { withWriteLock } from "../repo/lock.ts";

/** The version of the draft a call read, described in the command's own words. */
export function draftVersion(description: string): TOptional<TInteger> {
  return Type.Optional(Type.Integer({ minimum: 0, description }));
}

/** The ops of one edit, applied in order, all or none. */
export function draftOps<T extends TSchema>(op: T): TArray<T> {
  return Type.Array(op, { minItems: 1, maxItems: 100 });
}

/** The draft of something new: an app or a hub. */
interface NewDraft<B> {
  readonly store: Store<B>;
  readonly id: string;
  /** What it is, with its article: "an app" or "a hub". */
  readonly a: string;
  /** The published file's text, when something published has the id. */
  readonly published: () => Promise<string | undefined>;
  readonly body: B;
}

/** Starts the draft under the repo's write lock. An id a draft or a published file has is a conflict. */
export async function startDraft<B>(context: Context, draft: NewDraft<B>): Promise<void> {
  const { store, id, a, published, body } = draft;
  await withWriteLock(
    context.repoDir,
    async () => {
      const stored = await store.get(id);
      if (stored.draft !== undefined || (await published()) !== undefined) {
        throw new CommandError("conflict", `There is already ${a} ${id}. Pick another id.`);
      }
      if ((await store.update(id, stored.version, body)) === undefined) {
        throw new CommandError("conflict", `Someone created ${id} just now. Pick another id.`);
      }
    },
    { signal: context.signal },
  );
}
