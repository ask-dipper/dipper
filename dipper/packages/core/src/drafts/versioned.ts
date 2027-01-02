// Shared operations for versioned drafts kept by name (metrics, segments, dimensions, cubes,
// Cube views, cube access, dbt models, and pipes). Each feature supplies its name and store, while
// writes use the client repo's write lock and check the version the caller read.
import { isDeepStrictEqual } from "node:util";
import type { DraftBodies, DraftStores, OpenStore } from "./stores.ts";
import { personKey, personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withWriteLock, type Held } from "../repo/lock.ts";
import { mustBeAt, stale, storeOf, type Store } from "./store.ts";

/** Whatever a draft defines: the kind says what it is called (Drafts.nameOf). */
type Definition = object;

/** A stored draft: its definition, kept by its name, and who last changed it and when. */
interface Body<D> {
  readonly name: string;
  readonly definition: D;
  readonly by: string;
  readonly at: string;
}

/** The kinds of draft, each by its command group, such as metric for metric.draft. */
export type Noun = keyof DraftBodies;

/** One kind of draft: what its commands call it, and where the context keeps its drafts. */
export interface Drafts<D extends Definition> {
  readonly noun: Noun;
  /** The command that saves a draft of the kind, when it isn't the noun's own, such as metric.draft. */
  readonly command?: string;
  readonly openStore: (stores: DraftStores, open: OpenStore) => void;
  /** The name a definition's draft is kept by. */
  readonly nameOf: (definition: D) => string;
  readonly store: (context: Context) => Store<Body<D>> | undefined;
  /** A feature's precondition for saving a draft under this name, checked under the repo lock. */
  readonly beforeSave?: (context: Context, name: string) => Promise<void>;
}

/** A stored draft with its version. */
export type Kept<D> = Body<D> & { readonly version: number };

/** Whether the caller is who last changed the draft, in whatever case access.yaml has their email. */
export const changedByCaller = (context: Context, { by }: Pick<Body<object>, "by">): boolean =>
  personKey(by) === personOf(context);

/** What publishing a draft would do, for whoever is asked to allow it. */
export interface DraftTold {
  /** In plain words: what changes, who sees it, and anything to be careful of. */
  readonly summary: string;
  /** How it works, such as a metric's SQL, which the question keeps under Details. */
  readonly details?: string;
  /**
   * All of what changes, when the summary counts some of it. Null when Dipper can't describe it:
   * the AI model wrote the summary, or the draft is code or settings.
   */
  readonly described?: string | null;
}

/** The same for any draft, with the summary left undefined when Dipper has nothing to say of it. */
interface DraftShown extends Omit<DraftTold, "summary"> {
  readonly summary: string | undefined;
  /** Someone else last changed what Dipper can't fully describe, so the person is always asked. */
  readonly othersEdit?: boolean;
}

export type DraftSummary = (
  context: Context,
  name: string,
  version: number,
) => Promise<DraftShown | undefined>;

/** What the approval gate needs to ask a person before publishing a draft. */
export interface DraftPublishApproval {
  readonly guidance: string;
  readonly summary: DraftSummary;
}

/** What draft.publish's guidance says for most kinds. */
export const PREVIEWED =
  "Show the person the draft with draft.preview, then run draft.publish with the version it returns.";

/** Every draft of the kind, by name. */
export async function listDrafts<D extends Definition>(
  drafts: Drafts<D>,
  context: Context,
): Promise<Kept<D>[]> {
  return storeOf(drafts.store(context)).list();
}

/** What someone hears of a draft that isn't there, or that they may not see. */
export const missingDraft = (
  drafts: Pick<Drafts<object>, "command" | "noun">,
  name: string,
): CommandError =>
  new CommandError(
    "not_found",
    `There is no draft of ${name}. Draft it with ${drafts.command ?? `${drafts.noun}.draft`}, or see the drafts with draft.list.`,
  );

/** The draft kept by this name. Throws not_found when there is none. */
export async function readDraft<D extends Definition>(
  drafts: Drafts<D>,
  context: Context,
  name: string,
): Promise<Kept<D>> {
  const { version, draft } = await storeOf(drafts.store(context)).get(name);
  if (draft === undefined) {
    throw missingDraft(drafts, name);
  }
  return { ...draft, version };
}

/**
 * A summary of the draft at the version a publish names, in Dipper's own words from `say`.
 * Undefined when the person can't read the draft, when it is no longer at that version, or when
 * `say` throws a CommandError because it can't be published as drafted: a publish is then
 * refused, so there is nothing to say goes live.
 */
export function summaryOf<D extends Definition>(
  drafts: Drafts<D>,
  say: (kept: Kept<D>, context: Context) => Promise<DraftShown | string>,
): DraftSummary {
  return async (context, name, version) => {
    try {
      const kept = await readDraft(drafts, context, name);
      const told = kept.version === version ? await say(kept, context) : undefined;
      return typeof told === "string" ? { summary: told } : told;
    } catch (error) {
      if (error instanceof CommandError) {
        return undefined;
      }
      throw error;
    }
  };
}

/** What there is to say of a draft of code or settings when its question already says it. */
export const UNDESCRIBED: DraftShown = { summary: undefined, described: null };

/**
 * summaryOf for a draft of code or settings, such as a dbt model or a function, whose summary can't
 * say all that changes inside it. It marks one that someone else last changed.
 */
export function codeSummaryOf<D extends Definition>(
  drafts: Drafts<D>,
  say: (kept: Kept<D>, context: Context) => Promise<DraftShown> = async () =>
    Promise.resolve(UNDESCRIBED),
): DraftSummary {
  return summaryOf(drafts, async (kept, context) => {
    const told = await say(kept, context);
    return changedByCaller(context, kept) ? told : { ...told, othersEdit: true };
  });
}

/** Throws when the draft read isn't at the version the caller read. */
export function mustBeVersion<D extends Definition>(
  kept: Kept<D>,
  expected: number | undefined,
): void {
  mustBeAt(kept.name, { version: kept.version, draft: kept.definition }, expected);
}

/** Runs a change under the lock every writer of a draft holds. */
const locked = async <T>({ repoDir, signal }: Context, change: () => Promise<T>): Promise<T> =>
  withWriteLock(repoDir, change, { signal });

/** The version a store's update returned. Throws when the draft changed first. */
function written(name: string, version: number | undefined): number {
  if (version === undefined) {
    throw stale(name);
  }
  return version;
}

/** A publisher may change another author's draft. For commands that defer audit,
 * this makes it a shared change. Check the version we are about to replace under lock. */
async function beforeReplacing(context: Context, draft: Body<Definition> | undefined) {
  if (draft !== undefined && !changedByCaller(context, draft)) {
    await context.beforeEffect?.();
  }
}

/**
 * Saves the definition as its draft and returns the new version. `expected` is the version the
 * caller read, 0 for a name with no draft: a draft that changed since is refused.
 */
export async function saveDraft<D extends Definition>(
  drafts: Drafts<D>,
  context: Context,
  {
    definition,
    expected,
    checkCurrent,
  }: {
    readonly definition: D;
    readonly expected: number | undefined;
    readonly checkCurrent?: (current: D | undefined) => void;
  },
): Promise<number> {
  const name = drafts.nameOf(definition);
  const store = storeOf(drafts.store(context));
  return locked(context, async () => {
    await drafts.beforeSave?.(context, name);
    const stored = await store.get(name);
    checkCurrent?.(stored.draft?.definition);
    mustBeAt(name, stored, expected);
    await beforeReplacing(context, stored.draft);
    const at = context.now().toISOString();
    const next = { name, definition, by: context.person.email, at };
    const same = isDeepStrictEqual(stored.draft?.definition, definition);
    return written(name, await store.update(name, stored.version, next, same ? "leave" : "add"));
  });
}

/**
 * Puts a draft back to what it held before its last change, as a change of its own, and returns
 * the draft as it then is.
 */
export async function undoDraft<D extends Definition>(
  drafts: Drafts<D>,
  context: Context,
  { name, expected }: { readonly name: string; readonly expected: number | undefined },
): Promise<Kept<D>> {
  const store = storeOf(drafts.store(context));
  return locked(context, async () => {
    await drafts.beforeSave?.(context, name);
    const stored = await store.get(name);
    if (stored.draft === undefined) {
      throw missingDraft(drafts, name);
    }
    mustBeAt(name, stored, expected);
    const before = stored.earlier?.at(-1);
    if (before === undefined) {
      throw new CommandError(
        "not_found",
        `The draft of ${name} has no earlier change to go back to. To drop the whole draft, use draft.discard.`,
      );
    }
    await beforeReplacing(context, stored.draft);
    const at = context.now().toISOString();
    const next = { ...before, by: context.person.email, at };
    const version = written(name, await store.update(name, stored.version, next, "undo"));
    return { ...next, version };
  });
}

/** Removes the draft at the version the caller read, and returns what it held. */
export async function dropDraft<D extends Definition>(
  drafts: Drafts<D>,
  context: Context,
  { name, expected }: { readonly name: string; readonly expected: number | undefined },
): Promise<Kept<D>> {
  const store = storeOf(drafts.store(context));
  return locked(context, async () => {
    const kept = await readDraft(drafts, context, name);
    mustBeVersion(kept, expected);
    await beforeReplacing(context, kept);
    written(name, await store.update(name, kept.version, null));
    return kept;
  });
}

/** A draft as a publish committed it: its name, and the version that went into the commit. */
type Published = Pick<Kept<Definition>, "name" | "version">;

/**
 * Removes a draft a publish has just committed, if it is still the version published, and says
 * whether it went. A draft that changed since, or is gone, stays as it is. Pass the `held` lock
 * token when clearing inside an active `withWriteLock` / `changeRepoFile` / `withRepoChange`;
 * omit it when clearing after the commit lock has been released (such as after turning on a pipe
 * in Dagster) and this function takes the write lock itself.
 */
export async function clearPublished<D extends Definition>(
  drafts: Drafts<D>,
  context: Context,
  { name, version }: Published,
  held?: Held,
): Promise<boolean> {
  const clear = async (): Promise<boolean> =>
    (await storeOf(drafts.store(context)).update(name, version, null)) !== undefined;
  return held !== undefined ? clear() : locked(context, clear);
}
