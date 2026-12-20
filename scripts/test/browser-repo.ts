// Copies a client repo snapshot without tripping on ephemeral .git lock files.
import { cp } from "node:fs/promises";
import { basename, relative } from "node:path";

const GIT_LOCK = /\.lock(?:\.|$)/;

export interface CopyRepoOptions {
  readonly includeGit?: boolean;
}

export function shouldCopyRepoPath(
  repoDir: string,
  source: string,
  options: CopyRepoOptions = {},
): boolean {
  const rel = relative(repoDir, source);
  if (rel === "") {
    return true;
  }
  const [top] = rel.split(/[\\/]/);
  if (top === ".git") {
    return options.includeGit === true && !GIT_LOCK.test(basename(source));
  }
  return true;
}

export async function copyRepoSnapshot(
  sourceDir: string,
  targetDir: string,
  options: CopyRepoOptions = {},
): Promise<void> {
  await cp(sourceDir, targetDir, {
    recursive: true,
    filter: (source) => shouldCopyRepoPath(sourceDir, source, options),
  });
}
