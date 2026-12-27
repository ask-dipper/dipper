// Makes a change to the Cube model the one safe way (concept/metrics.md#adding-a-metric): Cube runs
// the changed file first, from a draft the live model never holds, then the file is written and
// committed as the person. Every kind of model edit goes through here.
import { isDeepStrictEqual } from "node:util";
import type { Context } from "../command.ts";
import { loadQuery, type CubeConnection } from "../cube/client.ts";
import { modelGroups } from "../cube/request.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { isVersion, stale, storeOf } from "../drafts/store.ts";
import { clearPublished, mustBeVersion, readDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile, type Edited } from "./change-repo.ts";
import { refuseBrokenViews } from "./view-check.ts";
import { withSavedDraft, type DraftFile } from "./cube-draft.ts";

/** What Cube is asked to run before a change to the model is written. */
interface Checking {
  /** What it runs, in the words of the error when it can't, such as orders.big_orders. */
  readonly what: string;
  readonly query: CubeQuery;
  /** What didn't happen when it can't. */
  readonly done: "published" | "removed" | "changed" | "renamed";
}

/** The file to write or remove, plus any files the change needs to check and commit with it. */
interface FileChange {
  readonly file: string;
  readonly text: string | undefined;
  /** The draft's placeholder for a removed file, so Cube does not read the live copy. */
  readonly draftText?: string;
  readonly beside?: readonly DraftFile[];
  readonly also?: readonly DraftFile[];
  /** Other inputs that must still match when Cube checked the file. */
  readonly checkedInputs?: string;
}

/** How a change to the model is checked and then written. */
export interface Checked<P extends FileChange, T> {
  /** What didn't happen when the change is refused. */
  readonly done: Checking["done"];
  /** Works the change out from the client repo as it is. Throws when it can't be made. */
  readonly plan: () => Promise<P>;
  /** A check of the plan that runs before Cube's, and throws to refuse the change. */
  readonly first?: (planned: P) => Promise<void>;
  /** What Cube verifies in the draft. Undefined when the change leaves it nothing to check. */
  readonly check: (
    planned: P,
  ) => Omit<Checking, "done"> | ((cube: CubeConnection) => Promise<void>) | undefined;
  readonly conflict?: (planned: P) => string;
  /** The commit's message and what the caller gets back, from the plan that is written. */
  readonly commit: (planned: P) => Omit<Edited<T>, "text"> | Promise<Omit<Edited<T>, "text">>;
}

interface DraftPublish<D, P extends FileChange, T> {
  readonly plan: (context: Context, definition: D) => Promise<P>;
  readonly first?: (planned: P, definition: D) => Promise<void>;
  readonly check: Checked<P, T>["check"];
  readonly commit: (planned: P, definition: D) => ReturnType<Checked<P, T>["commit"]>;
}

/** Cube checks the starting draft outside the lock. The commit and cleanup hold it together. */
export async function publishChecked<D extends object, P extends FileChange, T>(
  context: Context,
  drafts: Drafts<D>,
  { name, version }: { readonly name: string; readonly version: number | undefined },
  { plan, first, check, commit }: DraftPublish<D, P, T>,
): Promise<T> {
  const kept = await readDraft(drafts, context, name);
  mustBeVersion(kept, version);
  const { definition } = kept;
  const checked = await checkedFile(context, {
    done: "published",
    plan: async () => plan(context, definition),
    ...(first && { first: async (planned: P) => first(planned, definition) }),
    check,
    commit: async (planned) => commit(planned, definition),
  });
  return changeRepoFile(
    context,
    checked.file,
    async () => {
      const current = await storeOf(drafts.store(context)).get(name);
      if (!isVersion(current, kept.version)) {
        throw stale(name);
      }
      return checked.edit();
    },
    async (held) => {
      await clearPublished(drafts, context, kept, held);
    },
  );
}

/**
 * Makes a change to the model the one safe way (concept/metrics.md#adding-a-metric): Cube runs the
 * file as it would be, from a draft the live model never holds, and only then is the file written
 * and committed as the person. The change is planned again from the files the write lock holds, and
 * refused when they aren't the ones Cube ran, so what is written is always what Cube checked.
 */
export async function writeChecked<P extends FileChange, T>(
  context: Context,
  change: Checked<P, T>,
): Promise<T> {
  const checked = await checkedFile(context, change);
  return changeRepoFile(context, checked.file, checked.edit);
}

/** Validates the plan and returns the file edit to run under the repo lock. */
async function checkedFile<P extends FileChange, T>(
  context: Context,
  { done, plan, first, check, conflict, commit }: Checked<P, T>,
) {
  const planned = await plan();
  await refuseBrokenViews(
    context.repoDir,
    new Map([
      [planned.file, planned.text],
      ...(planned.also ?? []).map(({ file, text }) => [file, text] as const),
    ]),
  );
  await first?.(planned);
  const checking = check(planned);
  if (checking !== undefined) {
    const text = planned.text ?? planned.draftText;
    if (text === undefined) {
      throw new Error("A removed model file needs a placeholder for Cube to check.");
    }
    const otherModelFiles = (planned.also ?? []).filter(({ file }) => file.startsWith("model/"));
    await withSavedDraft(
      context,
      [{ file: planned.file, text }, ...(planned.beside ?? []), ...otherModelFiles],
      async (cube) => {
        if (typeof checking === "function") {
          await checking(cube);
        } else {
          await runInCube(context, cube, { ...checking, done });
        }
      },
    );
  }
  const edit = async (): Promise<Edited<T>> => {
    const again = await plan();
    if (
      again.file !== planned.file ||
      again.text !== planned.text ||
      again.checkedInputs !== planned.checkedInputs ||
      !isDeepStrictEqual(again.beside, planned.beside) ||
      !isDeepStrictEqual(again.also, planned.also)
    ) {
      throw new CommandError(
        "conflict",
        conflict?.(planned) ??
          `The model changed while Cube was checking it, so nothing was ${done}. Try again.`,
      );
    }
    return {
      text: again.text,
      ...(done === "renamed" && { preserveMemberIds: true }),
      ...(again.also === undefined ? {} : { also: again.also }),
      ...(await commit(again)),
    };
  };
  return { file: planned.file, edit };
}

/**
 * Runs a query on this connection as every group at once, so no person's groups narrow it. Where
 * Cube refuses, `failed` words the refusal from Cube's own message.
 */
export async function loadAsEveryGroup(
  context: Context,
  cube: CubeConnection,
  query: CubeQuery,
  failed: (message: string) => string,
): Promise<QueryResult> {
  const groups = await modelGroups(context.repoDir);
  try {
    return await loadQuery(cube, {
      query,
      groups,
      timezone: context.timezone,
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      modelGroups: async () => Promise.resolve(groups),
    });
  } catch (error) {
    if (error instanceof CommandError) {
      throw new CommandError(error.code, failed(error.message), { cause: error });
    }
    throw error;
  }
}

/**
 * Asks Cube for one row from the draft that holds the new member, as every group at once, so one
 * Cube can't compile or run is never written to the model. Callers use only whether it ran, or a
 * count that says nothing of any row.
 */
export async function runInCube(
  context: Context,
  cube: CubeConnection,
  { what, query, done }: Checking,
): Promise<QueryResult> {
  return loadAsEveryGroup(
    context,
    cube,
    query,
    (message) => `Cube couldn't run ${what}, so nothing was ${done}. ${message}`,
  );
}
