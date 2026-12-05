// Where drafts live between changes (concept/edit-lifecycle.md). The spec keeps them in a Pi
// Durable document; until then a file per draft (file.ts) or memory (memoryDrafts, below) stands
// in behind the same small interface, which knows nothing of files or what a draft holds.
import { CommandError } from "../errors.ts";

/**
 * A draft as the store holds it. `version` counts every change to the draft, a discard and a
 * publish too, so a version read from an earlier draft never matches a later one. Zero for a name
 * that never had a draft.
 */
export interface Stored<B> {
  readonly version: number;
  readonly draft: B | undefined;
}

/**
 * One shared draft per name, changed only when the caller read the latest version. `B` is what a
 * draft holds.
 */
export interface Store<B> {
  readonly get: (name: string) => Promise<Stored<B>>;
  /** Every draft there is, with its version. */
  readonly list: () => Promise<(B & { readonly version: number })[]>;
  /**
   * Replaces the draft with `next`, or deletes it when `next` is null, if its version is still
   * `expected`. Returns the new version, or undefined when someone changed it first. Callers hold
   * the client repo's write lock so no one else writes meanwhile.
   */
  readonly update: (name: string, expected: number, next: B | null) => Promise<number | undefined>;
}

/** The store drafts live in. Throws where the surface has none. */
export function storeOf<B>(store: Store<B> | undefined): Store<B> {
  if (store === undefined) {
    throw new CommandError(
      "not_set_up",
      "Drafts need somewhere to live: set DIPPER_DATA_DIR to a folder Dipper can write to.",
    );
  }
  return store;
}

/** Whether a draft is still the version the caller read: 0 for no draft. */
export function isVersion(
  { version, draft }: { readonly version: number; readonly draft: unknown },
  expected: number,
): boolean {
  return expected === (draft === undefined ? 0 : version);
}

/** A draft changed since the caller read it. */
export const stale = (id: string): CommandError =>
  new CommandError(
    "conflict",
    `The draft of ${id} changed since you read it. Read it again, then make your change.`,
  );

/** Drafts that last as long as the process, for tests and a web server with nowhere to keep them. */
export function memoryDrafts<B>(): Store<B> {
  const kept = new Map<string, Stored<B>>();
  return {
    get: async (name) => Promise.resolve(kept.get(name) ?? { version: 0, draft: undefined }),
    list: async () =>
      Promise.resolve(
        [...kept.values()].flatMap(({ version, draft }) =>
          draft === undefined ? [] : [{ ...draft, version }],
        ),
      ),
    update: async (name, expected, next) => {
      const version = kept.get(name)?.version ?? 0;
      if (version !== expected) {
        return Promise.resolve(undefined);
      }
      kept.set(name, { version: version + 1, draft: next ?? undefined });
      return Promise.resolve(version + 1);
    },
  };
}
