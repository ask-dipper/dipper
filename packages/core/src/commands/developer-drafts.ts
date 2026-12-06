// What the drafts developers check share, whichever they hold: a dbt model (dbt.ts) or one of the
// client's own pipes (source-pipes.ts). What draft.list shows of them, how a check commits the
// draft beside the client repo's history and says whether it is still the draft's, and how the
// draft's checks, their branch, and their scratch build go with it once it is discarded or
// published.
import Type, { type Static, type TProperties, type TSchema } from "typebox";
import type { Context } from "../command.ts";
import type { Drop } from "../loads/drop-runner.ts";
import { dropDraft, mustBeVersion, readDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import type { LoadRun } from "../loads/runner.ts";
import { dropAfter } from "../loads/drops.ts";
import { withWaiting } from "../loads/waiting.ts";
import { exitedWith, git, GIT_FATAL, isGitRoot } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { deleteScratch, scratchCommit } from "../repo/scratch.ts";
import { keptKind, type KeptKind } from "../drafts/kind.ts";

/**
 * How a kind's drafts are checked: the branch a check commits to, the drop job that deletes the
 * scratch build its checks leave, by the name they build it under, and the latest checks' runs.
 */
export interface Checking {
  readonly branch: (name: string) => string;
  readonly scratch: { readonly drop: Drop; readonly name: (name: string) => string };
  /** The latest run of each job that checks the draft, where Dagster is set up. */
  readonly runs: (context: Context, name: string) => Promise<readonly LoadRun[]>;
}

/** One kind of developer's draft, as draft.get, draft.list, and draft.discard take it. */
interface Keeping<D extends { readonly description: string }> {
  readonly approval: KeptKind["approval"];
  readonly drafts: Drafts<D>;
  /** The input's key that names the draft, such as model. */
  readonly key: string;
  readonly singular?: string;
  readonly plural?: string;
  readonly batchable?: "cube" | "dbt";
  readonly unpreviewed?: string;
  readonly Named: TSchema;
  readonly Kept: TSchema;
  /** What a listing shows beyond the description, if anything. */
  readonly listing?: { readonly fields: TProperties; of(draft: D): object };
  readonly checking: Checking;
}

const IN_FLIGHT = new Set<LoadRun["status"]>(["queued", "running"]);

/**
 * Stops each check of the draft still queued or running, since its result no longer matters.
 * Throws, with the draft kept, when Dagster won't stop one.
 */
async function stopChecks(context: Context, checking: Checking, name: string): Promise<void> {
  const { runs } = context;
  if (runs === undefined) {
    return;
  }
  const going = (await checking.runs(context, name)).filter(({ status }) => IN_FLIGHT.has(status));
  for (const { id } of going) {
    const outcome = await runs.cancel(id, context.signal);
    if (!outcome.canceled) {
      throw new CommandError(
        "upstream",
        `Dagster didn't stop the check of ${name}, run ${id}, so the draft stays: ${outcome.reason}`,
      );
    }
  }
}

/** What clearing a draft's checks leaves to say: why its scratch build or its branch stays. */
export const Cleared = Type.Object({
  dropProblem: Type.Optional(
    Type.String({
      description:
        "Why the draft's check left something behind, when it did: the drop of its scratch build didn't start, or its check branch wasn't deleted. The scratch build stays until a drop of it runs.",
    }),
  ),
});
export type Cleared = Static<typeof Cleared>;

/** Why the branch a draft's checks committed to stays, or undefined once it is gone. */
async function branchProblem(context: Context, branch: string): Promise<string | undefined> {
  const { repoDir } = context;
  try {
    if (await isGitRoot(repoDir)) {
      await withWriteLock(repoDir, async () => deleteScratch(repoDir, branch), {
        signal: context.signal,
      });
    }
    return undefined;
  } catch (error) {
    // The draft is gone already, so a lock that stayed busy or a git that refused is told, not thrown.
    if (error instanceof CommandError || exitedWith(error, GIT_FATAL) || exitedWith(error, 1)) {
      return `The check's branch ${branch} wasn't deleted: ${error instanceof Error ? error.message : String(error)}`;
    }
    throw error;
  }
}

/**
 * Deletes the branch a draft's checks committed to, and has Pipelines drop the scratch build they
 * left, once the draft is discarded or published. The draft is gone by then, so what couldn't be
 * cleared comes back as dropProblem instead of a throw: a drop that can't start, such as where
 * Dagster isn't set up, leaves the scratch build until a drop of it runs. Takes the write lock,
 * so never call it while holding it.
 */
export async function clearChecks(
  context: Context,
  { branch, scratch }: Pick<Checking, "branch" | "scratch">,
  name: string,
): Promise<Cleared> {
  const kept = await branchProblem(context, branch(name));
  const dropped = await dropAfter(context, scratch.drop, scratch.name(name));
  const problems = [kept, "dropProblem" in dropped ? dropped.dropProblem : undefined].filter(
    (each) => each !== undefined,
  );
  return problems.length === 0 ? {} : { dropProblem: problems.join(" ") };
}

/** Every problem clearing several drafts' checks left, as one. */
export function clearedAll(cleared: readonly Cleared[]): Cleared {
  const problems = cleared.flatMap(({ dropProblem }) =>
    dropProblem === undefined ? [] : [dropProblem],
  );
  return problems.length === 0 ? {} : { dropProblem: problems.join(" ") };
}

/**
 * The kind, whose list shows each draft's description. Discarding a draft stops its checks still
 * running, then deletes their branch and scratch build with it.
 */
export function developerKept<D extends { readonly description: string }>(
  kind: Keeping<D>,
): KeptKind {
  const { listing, checking, drafts } = kind;
  const kept = keptKind({
    ...kind,
    listed: {
      fields: { description: Type.String(), ...listing?.fields },
      of: (draft) => ({ description: draft.description, ...listing?.of(draft) }),
    },
  });
  return {
    ...kept,
    // What discard returns: the draft it held, and why its check left something behind, if it did.
    Kept: Type.Intersect([kind.Kept, Cleared]),
    discard: async (context, named) => {
      mustBeVersion(await readDraft(drafts, context, named.name), named.expected);
      await stopChecks(context, checking, named.name);
      const dropped = await dropDraft(drafts, context, named);
      return { ...dropped, ...(await clearChecks(context, checking, named.name)) };
    },
  };
}

/** The draft's version now, and its latest check, if any, with whether it read that version. */
function checkedNow<C extends { readonly version: number }>(
  version: number,
  check: C | undefined,
): { version: number; check?: C & { current: boolean } } {
  return {
    version,
    ...(check === undefined ? {} : { check: { ...check, current: check.version === version } }),
  };
}

/** As checkedNow, with why the check's run waits while it is queued behind other runs. */
export async function checkedWaiting<C extends { readonly version: number; readonly run: LoadRun }>(
  context: Context,
  version: number,
  latest: C | undefined,
): Promise<{ version: number; check?: C & { current: boolean } }> {
  const check =
    latest === undefined ? undefined : { ...latest, run: await withWaiting(context, latest.run) };
  return checkedNow(version, check);
}

/** A draft's files, committed for its check, and the run's own tags. */
interface ForCheck {
  readonly files: readonly { readonly file: string; readonly text: string }[];
  /** Files the client repo may hold that the draft no longer has. */
  readonly without?: readonly string[];
  readonly branch: string;
  readonly message: string;
  readonly tags: Readonly<Record<string, string>>;
}

/**
 * Commits a draft beside the client repo's history, on a branch of its own, so nothing anyone reads
 * changes. Returns the commit and the tags its check's run carries.
 */
export async function commitForCheck(
  context: Context,
  { files, without, branch, message, tags }: ForCheck,
): Promise<{ commit: string; tags: Record<string, string> }> {
  const { repoDir } = context;
  if (!(await isGitRoot(repoDir))) {
    throw new CommandError("not_set_up", "The client repo isn't its own git repo here.");
  }
  const author = context.person.email;
  const commit = await withWriteLock(
    repoDir,
    async () =>
      scratchCommit(repoDir, {
        files,
        author,
        message,
        branch,
        ...(without === undefined ? {} : { without }),
      }),
    { signal: context.signal },
  );
  return {
    commit,
    tags: { ...tags, "dipper/started-by": author, "dipper/surface": context.surface.name },
  };
}

interface PublishFile {
  readonly file: string;
  /** Undefined when the checked commit must leave the file out. */
  readonly text: string | undefined;
}

async function matchesFile(
  repoDir: string,
  commit: string,
  { file, text }: PublishFile,
): Promise<boolean> {
  const tree = `${commit}^{commit}`;
  try {
    if (text === undefined) {
      // An empty listing proves absence. A failed lookup doesn't.
      const args = ["--literal-pathspecs", "ls-tree", "--full-tree", tree, "--", file];
      return (await git(repoDir, args)) === "";
    }
    return (await git(repoDir, ["cat-file", "blob", `${tree}:${file}`])) === text;
  } catch (error) {
    // Git exits fatally for a commit or file that doesn't exist. Anything else passes on.
    if (exitedWith(error, GIT_FATAL)) {
      return false;
    }
    throw error;
  }
}

/** Refuses a publish under the repo write lock unless Dagster checked the files it would commit. */
export async function verifyCheckedFiles(
  repoDir: string,
  { commit }: { readonly commit?: string },
  command: string,
  files: readonly PublishFile[],
): Promise<void> {
  const again = `Run ${command} again before publishing.`;
  if (
    commit === undefined ||
    !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(commit) ||
    !(await isGitRoot(repoDir))
  ) {
    throw new CommandError("conflict", `The check has no verifiable commit. ${again}`);
  }
  for (const planned of files) {
    if (!(await matchesFile(repoDir, commit, planned))) {
      throw new CommandError(
        "conflict",
        `Couldn't verify ${planned.file} against the checked commit. ${again}`,
      );
    }
    // The repo writer skips a path that already matches in the working tree. Ensure it is
    // committed too, so a local edit isn't mistaken for a completed publish.
    if (
      (await repoText(repoDir, planned.file)) === planned.text &&
      !(await matchesFile(repoDir, "HEAD", planned))
    ) {
      throw new CommandError(
        "conflict",
        `${planned.file} matches the check locally but differs from HEAD. Resolve the local edit before publishing.`,
      );
    }
  }
}
