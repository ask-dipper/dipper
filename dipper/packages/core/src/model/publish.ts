// Makes a change to the Cube model the one safe way (concept/metrics.md#adding-a-metric): Cube runs
// the changed file first, from a draft the live model never holds, then the file is written and
// committed as the person. Every kind of model edit goes through here.
import { isDeepStrictEqual } from "node:util";
import type { TSchema } from "typebox";
import type { Context } from "../command.ts";
import { loadQuery, type CubeConnection } from "../cube/client.ts";
import { modelGroups } from "../cube/request.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { isVersion, stale, storeOf } from "../drafts/store.ts";
import {
  clearPublished,
  mustBeVersion,
  readDraft,
  type Drafts,
  type Kept,
} from "../drafts/versioned.ts";
import type { DraftCall, DraftStep, HeldDraft, LoadPart } from "../drafts/kind.ts";
import type { RepoChange } from "../repo/files.ts";
import { CommandError } from "../errors.ts";
import { withRepoChange, type Edited } from "./change-repo.ts";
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
interface FileChange extends RepoChange {
  /** The draft's placeholder for a removed file, so Cube does not read the live copy. */
  readonly draftText?: string;
  readonly beside?: readonly DraftFile[];
  /** Files written alongside it, including non-model files such as a term the metric replaces. */
  readonly also?: readonly RepoChange[];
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

/** How one kind of draft is published, on its own or with others in one commit. */
export interface ModelPublishing<D extends object, P extends FileChange, T> {
  readonly drafts: Drafts<D>;
  readonly plan: (context: Context, definition: D) => Promise<P>;
  /** A check of the plan that runs before Cube's, and throws to refuse the publish. */
  readonly first?: (context: Context, planned: P, definition: D) => Promise<void>;
  /** What Cube runs once the change is in the model. Undefined when there is nothing left to run. */
  readonly check: (planned: P) => Omit<Checking, "done"> | undefined;
  readonly commit: (
    context: Context,
    planned: P,
    definition: D,
  ) => ReturnType<Checked<P, T>["commit"]>;
}

/** A publish starts with a version we can verify and clear under the write lock. */
export interface ModelDraft<D> extends HeldDraft {
  readonly kept: Kept<D>;
}

export async function loadForPublish<D extends object>(
  context: Context,
  drafts: Drafts<D>,
  { name, version }: { readonly name: string; readonly version?: number | undefined },
): Promise<ModelDraft<D>> {
  const kept = await readDraft(drafts, context, name);
  mustBeVersion(kept, version);
  return {
    kept,
    verify: async () => {
      if (!isVersion(await storeOf(drafts.store(context)).get(name), kept.version)) {
        throw stale(name);
      }
    },
    clear: async (held) => clearPublished(drafts, context, kept, held),
  };
}

/** Cube checks the starting draft outside the lock. The commit and cleanup hold it together. */
export async function publishChecked<D extends object, P extends FileChange, T>(
  context: Context,
  { drafts, plan, first, check, commit }: ModelPublishing<D, P, T>,
  { name, version }: { readonly name: string; readonly version: number | undefined },
): Promise<T> {
  const draft = await loadForPublish(context, drafts, { name, version });
  const { definition } = draft.kept;
  return writeChecked(
    context,
    {
      done: "published",
      plan: async () => plan(context, definition),
      ...(first && { first: async (planned: P) => first(context, planned, definition) }),
      check,
      commit: async (planned) => commit(context, planned, definition),
    },
    [draft],
  );
}

/** The same publish as publishChecked, as one part of a change set. */
function partOf<D extends object, P extends FileChange, T>({
  drafts,
  plan,
  first,
  check,
  commit,
}: ModelPublishing<D, P, T>): LoadPart {
  return async (context, named) => {
    const { kept, verify, clear } = await loadForPublish(context, drafts, named);
    const { definition } = kept;
    return {
      verify,
      clear,
      plan: async (over) => {
        const planned = await plan(over, definition);
        const {
          also = planned.also ?? [],
          message,
          result,
        } = await commit(over, planned, definition);
        return {
          files: [{ file: planned.file, text: planned.text }, ...(planned.beside ?? []), ...also],
          ...(planned.checkedInputs === undefined ? {} : { checkedInputs: planned.checkedInputs }),
          message,
          result,
          first: async () => first?.(over, planned, definition),
          check: async (all) => {
            const checking = check(planned);
            if (checking !== undefined) {
              await runInCube(all, all.cube, { ...checking, done: "published" });
            }
          },
        };
      },
    };
  };
}

/** The query a plan carries for Cube to run, for a plan that may have none. */
export const ownCheck = ({
  check,
  name,
}: {
  readonly check?: CubeQuery | undefined;
  readonly name: string;
}): Omit<Checking, "done"> | undefined => check && { what: name, query: check };

/** A kind's draft.publish, and how its drafts join a change set. */
export function publishSteps<D extends object, P extends FileChange, T>(
  output: TSchema,
  publishing: ModelPublishing<D, P, T>,
  versionOf: (call: DraftCall) => number | undefined = ({ version }) => version,
): { readonly publish: DraftStep; readonly together: LoadPart } {
  return {
    publish: {
      output,
      run: async (call, context) =>
        publishChecked(context, publishing, { name: call.name, version: versionOf(call) }),
    },
    together: partOf(publishing),
  };
}

/** Only model files belong in Cube's draft. Non-model edits still have to match at commit. */
function filesForCube(planned: FileChange): DraftFile[] {
  const text = planned.text ?? planned.draftText;
  if (text === undefined) {
    throw new Error("A removed model file needs a placeholder for Cube to check.");
  }
  const files: DraftFile[] = [{ file: planned.file, text }, ...(planned.beside ?? [])];
  for (const other of planned.also ?? []) {
    if (other.file.startsWith("model/")) {
      if (other.text === undefined) {
        throw new Error("A companion model file must have text for Cube to check.");
      }
      files.push({ ...other, text: other.text });
    }
  }
  return files;
}

function sameChange(checked: FileChange, again: FileChange): boolean {
  return (
    again.file === checked.file &&
    again.text === checked.text &&
    again.checkedInputs === checked.checkedInputs &&
    isDeepStrictEqual(again.beside, checked.beside) &&
    isDeepStrictEqual(again.also, checked.also)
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
  { done, plan, first, check, conflict, commit }: Checked<P, T>,
  drafts: readonly HeldDraft[] = [],
): Promise<T> {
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
    await withSavedDraft(context, filesForCube(planned), async (cube) => {
      if (typeof checking === "function") {
        await checking(cube);
      } else {
        await runInCube(context, cube, { ...checking, done });
      }
    });
  }
  return withRepoChange(context, async (change, held) => {
    const result = await change(planned.file, async (): Promise<Edited<T>> => {
      for (const draft of drafts) {
        await draft.verify(held);
      }
      const again = await plan();
      if (!sameChange(planned, again)) {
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
    });
    for (const draft of drafts) {
      await draft.clear(held);
    }
    return result;
  });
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
