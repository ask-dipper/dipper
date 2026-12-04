// A commit that sits beside the client repo's history, for a job to read: HEAD with some files
// replaced, under a branch of its own, such as a dbt draft's check (concept/data-stack.md#changing-dbt-models).
// It is written with git's plumbing and an index of its own, so the working tree, the index, and
// the checked-out branch stay exactly as they were.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIPPER, git } from "./git.ts";

/** What a scratch commit holds and who it is by. */
export interface Scratch {
  /** Each file's path in the repo and its whole text. */
  readonly files: readonly { readonly file: string; readonly text: string }[];
  /** Files HEAD may hold that the commit leaves out, such as a pipe's Python it no longer has. */
  readonly without?: readonly string[];
  /** The captured commit to build from; otherwise use the current HEAD at the start. */
  readonly parent?: string;
  /** The person the commit is by, as an email. */
  readonly author: string;
  readonly message: string;
  /** The branch it is kept under, such as dipper/dbt-check/fct_refunds, which it replaces. */
  readonly branch: string;
}

/** Commits the pinned parent with the files replaced under the branch. */
export async function scratchCommit(repoDir: string, scratch: Scratch): Promise<string> {
  const parent = scratch.parent ?? (await git(repoDir, ["rev-parse", "HEAD"])).trim();
  const work = await mkdtemp(join(tmpdir(), "dipper-scratch-"));
  try {
    const index = { GIT_INDEX_FILE: join(work, "index") };
    const paths = await Promise.all(
      scratch.files.map(async ({ text }, at) => {
        const path = join(work, `file-${String(at)}`);
        await writeFile(path, text);
        return path;
      }),
    );
    await git(repoDir, ["read-tree", parent], index);
    if (paths.length > 0) {
      await stageFiles(repoDir, scratch.files, paths, index);
    }
    if (scratch.without !== undefined && scratch.without.length > 0) {
      await git(repoDir, ["update-index", "--force-remove", "--", ...scratch.without], index);
    }
    const tree = (await git(repoDir, ["write-tree"], index)).trim();
    const who = { GIT_AUTHOR_NAME: scratch.author, GIT_AUTHOR_EMAIL: scratch.author };
    const committer = { GIT_COMMITTER_NAME: DIPPER.name, GIT_COMMITTER_EMAIL: DIPPER.email };
    const commit = (
      await git(
        repoDir,
        ["-c", "commit.gpgsign=false", "commit-tree", tree, "-p", parent, "-m", scratch.message],
        {
          ...who,
          ...committer,
        },
      )
    ).trim();
    await git(repoDir, ["update-ref", `refs/heads/${scratch.branch}`, commit]);
    return commit;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Deletes a scratch commit's branch, as once its draft is gone. One that isn't there is fine. */
export async function deleteScratch(repoDir: string, branch: string): Promise<void> {
  await git(repoDir, ["update-ref", "-d", `refs/heads/${branch}`]);
}

async function stageFiles(
  repoDir: string,
  files: Scratch["files"],
  paths: readonly string[],
  index: Readonly<Record<string, string>>,
): Promise<void> {
  const blobs = (await git(repoDir, ["hash-object", "-w", "--", ...paths])).trim().split("\n");
  // One update-index for every file, not one git process each.
  const infos = files.flatMap(({ file }, at) => [
    "--cacheinfo",
    `100644,${blobs[at] ?? ""},${file}`,
  ]);
  await git(repoDir, ["update-index", "--add", ...infos], index);
}
