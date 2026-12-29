// Move main to one reviewed commit, never merge different versions of the project.
// Git updates the working tree, index and branch together. No files are rewritten by Dipper.
import { CommandError } from "../errors.ts";
import { git, headCommit } from "./git.ts";

function projectFiles(diff: string): boolean {
  // --raw -z --no-renames returns pairs: modes, object names and status; then a path.
  const parts = diff.split("\0");
  if (parts.pop() !== "" || parts.length === 0 || parts.length % 2 !== 0) {
    return false;
  }
  return parts.every((part, i) =>
    i % 2 === 0
      ? /^:(?:100644|000000) (?:100644|000000) [a-f0-9]+ [a-f0-9]+ [AMD]$/u.test(part)
      : /^transform\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:sql|yml|yaml)$/u.test(part),
  );
}

/** The caller holds the repo's write lock and has verified this commit's check. */
export async function publishProject(repoDir: string, commit: string): Promise<void> {
  const branch = (await git(repoDir, ["branch", "--show-current"])).trim();
  const parent = (await git(repoDir, ["show", "-s", "--format=%P", commit])).trim();
  if (branch !== "main" || parent !== (await headCommit(repoDir))) {
    throw new CommandError(
      "conflict",
      "Prepare one commit on top of the current main branch and check it again.",
    );
  }
  const diff = await git(repoDir, [
    "diff-tree",
    "-r",
    "--raw",
    "-z",
    "--no-renames",
    parent,
    commit,
  ]);
  if (!projectFiles(diff)) {
    throw new CommandError(
      "conflict",
      "The prepared commit must change only regular SQL and YAML files under transform/.",
    );
  }
  const status = await git(repoDir, [
    "--no-optional-locks",
    "status",
    "--porcelain",
    "--untracked-files=all",
    "--",
    "transform",
    "client.yaml",
  ]);
  if (status !== "") {
    throw new CommandError(
      "conflict",
      "Save the local edits to transform/ or client.yaml before publishing.",
    );
  }
  await git(repoDir, [
    "merge",
    "--ff-only",
    "--no-autostash",
    "--no-overwrite-ignore",
    "--quiet",
    commit,
  ]);
}
