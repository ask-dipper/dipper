// Where drafts live between changes (concept/edit-lifecycle.md#app-drafts). The spec keeps
// them in a Pi Durable document; until then a file per app (file.ts) or memory (memoryDrafts,
// below) stands in behind the same small interface, which knows nothing of files.
import { CommandError } from "../errors.ts";
import type { DraftBody } from "./schema.ts";

/**
 * An app's draft as the store holds it. `version` counts every change to the app's drafts, a
 * discard and a publish too, so a version read from an earlier draft never matches a later one.
 * Zero for an app that never had a draft.
 */
export interface Stored<B> {
  readonly version: number;
  readonly draft: B | undefined;
}
export type StoredDraft = Stored<DraftBody>;

/**
 * One shared draft per app, or per hub, changed only when the caller read the latest version. `B`
 * is what a draft holds.
 */
export interface Store<B> {
  readonly get: (app: string) => Promise<Stored<B>>;
  /** Every draft there is, with its version. */
  readonly list: () => Promise<(B & { readonly version: number })[]>;
  /**
   * Replaces the app's draft with `next`, or deletes it when `next` is null, if its version is
   * still `expected`. Returns the new version, or undefined when someone changed it first. The
   * caller holds the client repo's write lock (held.ts), so no one else writes meanwhile.
   */
  readonly update: (app: string, expected: number, next: B | null) => Promise<number | undefined>;
}

/** The apps' drafts. */
export type DraftStore = Store<DraftBody>;

/** The store an app's or a hub's drafts live in. Throws where the surface has none. */
export function storeOf<B>(store: Store<B> | undefined): Store<B> {
  if (store === undefined) {
    throw new CommandError(
      "not_set_up",
      "Drafts need somewhere to live: set DIPPER_DATA_DIR to a folder Dipper can write to.",
    );
  }
  return store;
}

/** Whether an app's or a hub's draft is still the version the caller read: 0 for no draft. */
export function isVersion(
  { version, draft }: { readonly version: number; readonly draft: unknown },
  expected: number,
): boolean {
  return expected === (draft === undefined ? 0 : version);
}

/** An app's or a hub's draft changed since the caller read it. */
export const stale = (id: string): CommandError =>
  new CommandError(
    "conflict",
    `The draft of ${id} changed since you read it. Read it again, then make your change.`,
  );

/** The draft to publish: its app or hub, and the version the caller read, if they named one. */
export interface Named {
  readonly id: string;
  readonly expected: number | undefined;
  /** The command that reads the draft again, such as app.draft.get. */
  readonly get: string;
}

/**
 * Throws when the draft to publish changed since the version the caller read, so an approval of
 * the draft as it was never covers a change made after it.
 */
export function mustBeRead(stored: Stored<unknown>, { id, expected, get }: Named): void {
  if (expected !== undefined && !isVersion(stored, expected)) {
    throw new CommandError(
      "conflict",
      `The draft of ${id} changed since you read it. Read it again with ${get}, then publish that version.`,
    );
  }
}

/** Drafts that last as long as the process, for tests and a web server with nowhere to keep them. */
export function memoryDrafts<B = DraftBody>(): Store<B> {
  const kept = new Map<string, Stored<B>>();
  return {
    get: async (app) => Promise.resolve(kept.get(app) ?? { version: 0, draft: undefined }),
    list: async () =>
      Promise.resolve(
        [...kept.values()].flatMap(({ version, draft }) =>
          draft === undefined ? [] : [{ ...draft, version }],
        ),
      ),
    update: async (app, expected, next) => {
      const version = kept.get(app)?.version ?? 0;
      if (version !== expected) {
        return Promise.resolve(undefined);
      }
      kept.set(app, { version: version + 1, draft: next ?? undefined });
      return Promise.resolve(version + 1);
    },
  };
}
