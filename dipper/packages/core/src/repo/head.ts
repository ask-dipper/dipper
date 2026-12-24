// The commit HEAD names in the client repo, read from git's own files, so a page that lists apps
// doesn't start a git process on every request. Git answers wherever those files alone can't say.
// The reads block: each takes a few microseconds, less than handing it to another thread, and
// doesn't wait there behind slower work.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { revParseAtRoot } from "./git.ts";

/** Each client repo's .git folder, as it was when git last said the repo is its own git root. */
const confirmed = new Map<string, string>();

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BRANCH = /^ref: (refs\/heads\/\S+)$/;

/**
 * The full id of the commit HEAD names now. Undefined when the folder isn't the root of its own git
 * repo, or the repo has no commits yet. Nothing of the answer is kept, so a new commit shows at
 * once.
 */
export async function headAt(repoDir: string): Promise<string | undefined> {
  const folder = gitFolder(repoDir);
  if (folder !== undefined && confirmed.get(repoDir) === folder) {
    const head = headIn(join(repoDir, ".git"));
    if (head !== undefined) {
      return head;
    }
  }
  // --revs-only prints no revision when the repo has no commits yet.
  const answers = await revParseAtRoot(repoDir, ["--revs-only", "HEAD"]);
  if (folder === undefined || answers === undefined) {
    confirmed.delete(repoDir);
  } else {
    confirmed.set(repoDir, folder);
  }
  return answers?.[0];
}

/**
 * What tells the repo's .git folder from one put in its place. Undefined when there is none, or it
 * is a file that points to a folder elsewhere, as in a linked worktree.
 */
function gitFolder(repoDir: string): string | undefined {
  try {
    const found = statSync(join(repoDir, ".git"), { bigint: true });
    return found.isDirectory()
      ? [found.dev, found.ino, found.birthtimeNs].map(String).join(":")
      : undefined;
  } catch {
    // Whatever is wrong with it, git says so in its own words.
    return undefined;
  }
}

/** The commit named by HEAD, or by the branch it is on when the branch has a file of its own. */
function headIn(gitDir: string): string | undefined {
  const head = firstLine(join(gitDir, "HEAD"));
  const branch = BRANCH.exec(head)?.[1];
  if (branch === undefined) {
    return commitIn(head);
  }
  return branch.includes("..") ? undefined : commitIn(firstLine(join(gitDir, branch)));
}

function commitIn(text: string): string | undefined {
  return COMMIT.test(text) ? text : undefined;
}

/** The file's text without its newline. Empty when it can't be read, such as a packed branch. */
function firstLine(path: string): string {
  try {
    return readFileSync(path, "utf8").trimEnd();
  } catch {
    // Not every branch has a file, and git reads the ones that don't.
    return "";
  }
}
