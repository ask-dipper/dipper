// Disk and git helpers for custom app packages under apps/<id>/ (concept/custom-apps.md).
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { CustomFilePath, type App } from "@dipper/contracts";
import { Value } from "typebox/value";
import { ifMissing } from "../../repo/files.ts";
import { exitedWith, fileAt, git, GIT_FATAL, isGitRoot } from "../../repo/git.ts";

const PACKAGE_DIRS = ["src", "functions", "tables", "tests"] as const;

async function collectDir(root: string, rel: string, out: Record<string, string>): Promise<void> {
  const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(ifMissing([]));
  for (const entry of entries) {
    const next = `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      await collectDir(root, next, out);
    } else if (entry.isFile() && Value.Check(CustomFilePath, next)) {
      out[next] = await readFile(join(root, next), "utf8");
    }
  }
}

/** Reads every valid custom app package file (src/, functions/, tables/, tests/) from disk. */
export async function readCustomFiles(
  repoDir: string,
  id: string,
): Promise<Record<string, string>> {
  const root = join(repoDir, "apps", id);
  const out: Record<string, string> = {};
  for (const dir of PACKAGE_DIRS) {
    await collectDir(root, dir, out);
  }
  return out;
}

/** Deterministic content hash of a custom app's package files, for drift detection. */
export function customFilesHash(files: Readonly<Record<string, string>>): string {
  const hash = createHash("sha256");
  for (const path of Object.keys(files).toSorted()) {
    hash.update(path);
    hash.update("\0");
    hash.update(files[path] ?? "");
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** Fingerprint of the exact app definition, files and saved checks a test covered. */
export function packageHashOf(app: App, files: Readonly<Record<string, string>>): string {
  return customFilesHash({ ...files, "app.yaml": JSON.stringify(app) });
}

/** Every file inside apps/<id>/ relative to repoDir, for atomic app deletion. */
export async function listAppRepoFiles(repoDir: string, id: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(rel: string): Promise<void> {
    const entries = await readdir(join(repoDir, rel), { withFileTypes: true }).catch(ifMissing([]));
    for (const entry of entries) {
      const next = join(rel, entry.name);
      if (entry.isDirectory()) {
        await walk(next);
      } else if (entry.isFile()) {
        found.push(next);
      }
    }
  }
  await walk(join("apps", id));
  return found.toSorted();
}

export interface CustomTreeSnapshot {
  readonly appYaml: string;
  readonly files: Record<string, string>;
}

/** Reads app.yaml and every custom package file for apps/<id>/ at a git commit. */
export async function customTreeAt(
  repoDir: string,
  id: string,
  commit: string,
): Promise<CustomTreeSnapshot | undefined> {
  if (!(await isGitRoot(repoDir))) {
    return undefined;
  }
  const prefix = `apps/${id}/`;
  const appYaml = await fileAt(repoDir, commit, `${prefix}app.yaml`);
  if (appYaml === undefined) {
    return undefined;
  }
  let listed: string;
  try {
    listed = await git(repoDir, ["ls-tree", "-r", "--name-only", commit, "--", `apps/${id}`]);
  } catch (error) {
    if (exitedWith(error, GIT_FATAL)) {
      return undefined;
    }
    throw error;
  }
  const files: Record<string, string> = {};
  for (const repoPath of listed.split("\n").filter(Boolean)) {
    if (!repoPath.startsWith(prefix)) {
      continue;
    }
    const rel = repoPath.slice(prefix.length);
    if (!Value.Check(CustomFilePath, rel)) {
      continue;
    }
    const text = await fileAt(repoDir, commit, repoPath);
    if (text !== undefined) {
      files[rel] = text;
    }
  }
  return { appYaml, files };
}
