// Where drafts live between changes (concept/edit-lifecycle.md): a file per draft (file.ts), or
// memory (memoryDrafts, below), behind one small interface that knows nothing of files or what a
// draft holds.
import { CommandError, required } from "../errors.ts";

/**
 * A draft as the store holds it. `version` counts every change to the draft, a discard and a
 * publish too, so a version read from an earlier draft never matches a later one. Zero for a name
 * that never had a draft.
 */
export interface Stored<B> {
  readonly version: number;
  readonly draft: B | undefined;
  /** The draft as it was before each of its last changes, oldest first, where the store keeps them. */
  readonly earlier?: readonly B[];
}

/**
 * What a change does to the earlier versions kept: adds the one it replaces, takes out the last,
 * which it puts back, leaves them, or drops them all, since none would still fit.
 */
type Earlier = "add" | "undo" | "leave" | "drop";

/** How many earlier versions a draft keeps, and how much text, past the last one. */
const EARLIER_CAP = 20;
const EARLIER_TEXT_CAP = 2_000_000;

/** The earlier versions kept after a change. A discard or a publish keeps none. */
export function earlierAfter<B>(
  { draft, earlier = [] }: Omit<Stored<B>, "version">,
  next: B | null,
  change: Earlier,
): readonly B[] {
  if (next === null || draft === undefined || change === "drop") {
    return [];
  }
  if (change !== "add") {
    return change === "undo" ? earlier.slice(0, -1) : earlier;
  }
  const all = [...earlier, draft].slice(-EARLIER_CAP);
  let room = EARLIER_TEXT_CAP;
  const first = all.findLastIndex((each) => (room -= JSON.stringify(each).length) < 0);
  return all.slice(Math.min(first + 1, all.length - 1));
}

/**
 * One shared draft per name, changed only when the caller read the latest version. `B` is what a
 * draft holds.
 */
export interface Store<B> {
  readonly get: (name: string) => Promise<Stored<B>>;
  /** Every draft (or just the given names), with its version. Skips unreadable drafts. */
  readonly list: (only?: ReadonlySet<string>) => Promise<(B & { readonly version: number })[]>;
  /**
   * Replaces the draft with `next`, or deletes it when `next` is null, if its version is still
   * `expected`. Returns the new version, or undefined when someone changed it first. Callers hold
   * the client repo's write lock so no one else writes meanwhile.
   */
  readonly update: (
    name: string,
    expected: number,
    next: B | null,
    earlier?: Earlier,
  ) => Promise<number | undefined>;
}

/** The store drafts live in. Throws where the surface has none. */
export function storeOf<B>(store: Store<B> | undefined): Store<B> {
  return required(
    store,
    "Drafts need somewhere to live: set DIPPER_DATA_DIR to a folder Dipper can write to.",
  );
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

/**
 * Throws when the draft isn't at the version the caller read. A caller that names none takes the
 * draft as it is now.
 */
export function mustBeAt(
  id: string,
  stored: { readonly version: number; readonly draft: unknown },
  expected: number | undefined,
  options?: ConflictWording,
): void {
  if (expected !== undefined && !isVersion(stored, expected)) {
    throw versionConflict(id, stored, expected, options);
  }
}

/** What the caller was doing, and the command that reads the draft again. */
interface ConflictWording {
  readonly action?: "edit" | "publish" | "discard";
  readonly readWith?: string;
}

/** Clear conflict message distinguishing closed drafts, existing drafts (expected 0), and stale versions. */
function versionConflict(
  id: string,
  stored: { readonly version: number; readonly draft: unknown },
  expected: number,
  { action = "edit", readWith = "draft.get" }: ConflictWording = {},
): CommandError {
  if (stored.draft === undefined) {
    const suffix =
      action === "edit"
        ? " (the previous draft was published or discarded). Pass version: 0 (or omit version) to start a new draft."
        : " (it was already published or discarded).";
    return new CommandError("conflict", `There is no open draft of ${id}${suffix}`);
  }
  const read = `Read it again with ${readWith}`;
  if (expected === 0) {
    return new CommandError(
      "conflict",
      `${id} already has an open draft (version ${String(stored.version)}). ${read}, then retry with version ${String(stored.version)}.`,
    );
  }
  const verb = action === "publish" ? "publish" : action === "discard" ? "discard" : "use";
  return new CommandError(
    "conflict",
    `The draft of ${id} changed since you read it. Expected version ${String(expected)}, current version is ${String(stored.version)}. ${read}, then ${verb} version ${String(stored.version)}.`,
  );
}

/** Drafts that last as long as the process, for tests and a web server with nowhere to keep them. */
export function memoryDrafts<B>(): Store<B> {
  const kept = new Map<string, Stored<B>>();
  return {
    get: async (name) => Promise.resolve(kept.get(name) ?? { version: 0, draft: undefined }),
    list: async (only) =>
      Promise.resolve(
        [...kept].flatMap(([name, { version, draft }]) =>
          draft === undefined || (only && !only.has(name)) ? [] : [{ ...draft, version }],
        ),
      ),
    update: async (name, expected, next, change = "add") => {
      const stored = kept.get(name) ?? { version: 0, draft: undefined };
      const { version } = stored;
      if (version !== expected) {
        return Promise.resolve(undefined);
      }
      const earlier = earlierAfter(stored, next, change);
      kept.set(name, { version: version + 1, draft: next ?? undefined, earlier });
      return Promise.resolve(version + 1);
    },
  };
}
