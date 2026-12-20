// Copies a client git repo snapshot without tripping on ephemeral .git lock files.
import { cp } from "node:fs/promises";
import { basename, relative } from "node:path";

const DIPPER_TEMP_LOCK = /^dipper-[\w-]+\.lock\./;

export function shouldCopyRepoPath(repoDir: string, source: string): boolean {
  const rel = relative(repoDir, source);
  if (rel === "") {
    return true;
  }
  const parts = rel.split(/[\\/]/);
  if (parts[0] !== ".git") {
    return true;
  }
  const name = basename(source);
  if (name.endsWith(".lock")) {
    return false;
  }
  return !(parts.length === 2 && DIPPER_TEMP_LOCK.test(name));
}

export async function copyRepoSnapshot(sourceDir: string, targetDir: string): Promise<void> {
  await cp(sourceDir, targetDir, {
    recursive: true,
    filter: (source) => shouldCopyRepoPath(sourceDir, source),
  });
}
