// Drafts an editor may make and someone else publishes, such as a Python function, a component, or
// a metric: the editor sees and changes their own, and whoever may publish sees them all.
import type { Context } from "../command.ts";
import { personKey } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { mayRun } from "../calls/command.ts";
import { withWriteLock } from "../repo/lock.ts";
import type { IsBody } from "./file.ts";
import { stale, type Store } from "./store.ts";
import type { Drafts, Kept } from "./versioned.ts";

/** Who publishes code for everyone: developers, admins, and Dipper's support account. */
export const CODE_PUBLISHERS = {
  role: "developer",
  orAdmin: true,
  orSupport: true,
} as const;

/** Whether the person may read and change this draft. */
export const seesDraft = (context: Context, { by }: Pick<Kept<object>, "by">): boolean =>
  by === context.person.email || mayRun(context.person, CODE_PUBLISHERS);

/** One kind of such drafts, and how the rest of Dipper reads and rewrites them. */
export interface Authored<D extends object> {
  readonly drafts: Drafts<D>;
  /** The draft of this name, when there is one the person may see. */
  readonly visible: (context: Context, name: string) => Promise<Kept<D> | undefined>;
  /** All drafts, optionally limited to these names, whoever made them. None without a store. */
  readonly every: (context: Context, only?: ReadonlySet<string>) => Promise<Kept<D>[]>;
  /**
   * Rewrites every draft, still as its author's, and returns the names of those that changed. Each
   * then has a new version, so nobody publishes one they read before, and nothing to undo, since
   * its earlier versions aren't rewritten.
   */
  readonly rewrite: (context: Context, change: (definition: D) => D) => Promise<string[]>;
}

type Body<D> = Omit<Kept<D>, "version">;

async function rewriteAll<D extends object>(
  store: Store<Body<D>>,
  isBody: IsBody<Body<D>>,
  change: (definition: D) => D,
): Promise<string[]> {
  const changed: string[] = [];
  for (const { version, name, definition, by, at } of await store.list()) {
    const next = { name, definition: change(definition), by, at };
    if (JSON.stringify(next.definition) === JSON.stringify(definition) || !isBody(next)) {
      continue;
    }
    if ((await store.update(name, version, next, "drop")) === undefined) {
      throw stale(name);
    }
    changed.push(name);
  }
  return changed;
}

/**
 * Keeps every draft of someone who left under another name, so whoever has their address next can't
 * see or save over it, while publishers still can. Callers hold the client repo's write lock.
 */
export async function retireAuthor<D extends object>(
  store: Store<Body<D>> | undefined,
  person: string,
  former: string,
): Promise<void> {
  for (const { version, name, definition, by, at } of (await store?.list()) ?? []) {
    if (
      personKey(by) === person &&
      (await store?.update(name, version, { name, definition, by: former, at }, "leave")) ===
        undefined
    ) {
      throw stale(name);
    }
  }
}

/** Refuses to save over a draft the person may not see, checked under the repo lock. */
export const savesOwn =
  <D extends object>(storage: Pick<Drafts<D>, "noun" | "command" | "store">) =>
  async (context: Context, name: string): Promise<void> => {
    const stored = await storage.store(context)?.get(name);
    if (stored?.draft !== undefined && !seesDraft(context, stored.draft)) {
      throw new CommandError(
        "forbidden",
        `Someone else is drafting ${name}. Save yours under another name with ${storage.command ?? `${storage.noun}.draft`}.`,
      );
    }
  };

export function authoredDrafts<D extends { readonly name: string }>(
  storage: Pick<Drafts<D>, "noun" | "command" | "store" | "openStore">,
  isBody: IsBody<Body<D>>,
): Authored<D> {
  const drafts: Drafts<D> = {
    ...storage,
    nameOf: ({ name }) => name,
    beforeSave: savesOwn(storage),
  };
  return {
    drafts,
    visible: async (context, name) => {
      const stored = await storage.store(context)?.get(name);
      return stored?.draft !== undefined && seesDraft(context, stored.draft)
        ? { ...stored.draft, version: stored.version }
        : undefined;
    },
    every: async (context, only) => (await storage.store(context)?.list(only)) ?? [],
    rewrite: async (context, change) => {
      const store = storage.store(context);
      return store === undefined
        ? []
        : withWriteLock(context.repoDir, async () => rewriteAll(store, isBody, change), {
            signal: context.signal,
          });
    },
  };
}
