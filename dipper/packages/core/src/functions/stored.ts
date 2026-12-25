// The drafts of the workspace's functions (concept/functions.md#who-writes-them): one per name. An
// editor sees and changes their own, and whoever may publish sees them all.
import type { Context } from "../command.ts";
import { mayRun } from "../kernel/command.ts";
import { draftStorage, fits } from "../drafts/stores.ts";
import { listDrafts, type Drafts, type Kept } from "../drafts/versioned.ts";
import { stale } from "../drafts/store.ts";
import { CommandError } from "../errors.ts";
import { withWriteLock } from "../repo/lock.ts";
import { FunctionDraftBody, type FunctionDraft } from "./schema.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    function: FunctionDraftBody;
  }
}

/** Who publishes a function for everyone: developers, admins, and Dipper's support account. */
export const FUNCTION_PUBLISHERS = {
  role: "developer",
  orAdmin: true,
  orSupport: true,
} as const;

/** Whether the person may read and change this draft. */
export const seesDraft = (context: Context, { by }: Pick<Kept<object>, "by">): boolean =>
  by === context.person.email || mayRun(context.person, FUNCTION_PUBLISHERS);

const storage = draftStorage("function", "function-drafts", fits(FunctionDraftBody));

/** The draft of this name, when there is one the person may see. */
export async function visibleDraft(
  context: Context,
  name: string,
): Promise<Kept<FunctionDraft> | undefined> {
  const stored = await storage.store(context)?.get(name);
  return stored?.draft !== undefined && seesDraft(context, stored.draft)
    ? { ...stored.draft, version: stored.version }
    : undefined;
}

export const FUNCTION_DRAFTS: Drafts<FunctionDraft> = {
  ...storage,
  nameOf: ({ name }) => name,
  beforeSave: async (context, name) => {
    const stored = await storage.store(context)?.get(name);
    if (stored?.draft !== undefined && !seesDraft(context, stored.draft)) {
      throw new CommandError(
        "forbidden",
        `Someone else is drafting ${name}. Save yours under another name with function.draft.`,
      );
    }
  },
};

/** Every draft of a function, whoever made it. None where the surface keeps no drafts. */
export async function functionDrafts(context: Context): Promise<Kept<FunctionDraft>[]> {
  return storage.store(context) === undefined ? [] : listDrafts(FUNCTION_DRAFTS, context);
}

/**
 * Rewrites the source of every draft of a function, still as its author's, and returns the names
 * of those that changed. Each then has a new version, so nobody publishes one they read before.
 */
export async function rewriteFunctionDrafts(
  context: Context,
  rewrite: (source: string) => string,
): Promise<string[]> {
  const store = storage.store(context);
  if (store === undefined) {
    return [];
  }
  return withWriteLock(
    context.repoDir,
    async () => {
      const changed: string[] = [];
      for (const { version, ...draft } of await store.list()) {
        const { definition, name } = draft;
        const next = {
          ...draft,
          definition: { ...definition, source: rewrite(definition.source) },
        };
        if (next.definition.source === definition.source || !fits(FunctionDraftBody)(next)) {
          continue;
        }
        if ((await store.update(name, version, next)) === undefined) {
          throw stale(name);
        }
        changed.push(name);
      }
      return changed;
    },
    { signal: context.signal },
  );
}
