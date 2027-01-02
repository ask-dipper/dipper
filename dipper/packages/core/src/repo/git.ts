// Git in the client repo, for changes that commit like a publish (concept/edit-lifecycle.md).
// Commits stay local: pushing through the client's GitHub App comes with publishing.
import { execFile } from "node:child_process";
import { copyFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { toolEnv } from "../config.ts";
import { CommandError, ifMissing } from "../errors.ts";

const run = promisify(execFile);

/** Who git records as making Dipper's commits. The person who made the change is the author. */
export const DIPPER = { name: "Dipper", email: "dipper@localhost" };

const COMMITTER = ["-c", `user.name=${DIPPER.name}`, "-c", `user.email=${DIPPER.email}`];

/** How long one git call may take. A commit runs the client repo's own hooks, which can be slow. */
const TIMEOUT_MS = 120_000;
/** The most a git call may print, well past a long history of apps/ or a large file. */
const MAX_OUTPUT = 256 * 1024 * 1024;
/**
 * Git's exit status for a fatal error, the one it gives outside any repo, or for a commit or file
 * that doesn't exist.
 */
export const GIT_FATAL = 128;

/**
 * Runs git in the folder and returns what it printed. Throws when git fails: the error git gives
 * when it exits with a failure, which callers read, and a CommandError when git can't start, runs
 * too long, or prints too much. `env` adds git's own variables, such as GIT_INDEX_FILE, to the
 * ones Dipper's environment leaves it.
 */
export async function git(
  repoDir: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Promise<string> {
  const options = { cwd: repoDir, env: { ...toolEnv("git"), ...env } };
  try {
    const { stdout } = await run("git", [...args], {
      ...options,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT,
    });
    return stdout;
  } catch (error) {
    throw readable(error, `git ${subcommand(args)}`);
  }
}

/** The git command the arguments run, such as commit, past any -c settings before it. */
function subcommand(args: readonly string[]): string {
  const at = args.findIndex((arg, index) => !arg.startsWith("-") && args[index - 1] !== "-c");
  return args[at] ?? "";
}

/** Git's error as a CommandError where git didn't run to the end, and as it is where it did. */
function readable(error: unknown, what: string): unknown {
  if (!(error instanceof Error)) {
    return error;
  }
  if ("killed" in error && error.killed === true) {
    const seconds = String(TIMEOUT_MS / 1000);
    const message = `${what} didn't finish within ${seconds} s and was stopped. A commit runs the client repo's own hooks, so check them.`;
    return new CommandError("upstream", message, { cause: error });
  }
  const code = "code" in error ? error.code : undefined;
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    const message = `${what} printed more than ${String(MAX_OUTPUT / 1024 / 1024)} MB.`;
    return new CommandError("upstream", message, { cause: error });
  }
  if (code === "ENOENT") {
    const message = "Dipper can't run git. Install git where Dipper runs.";
    return new CommandError("not_set_up", message, { cause: error });
  }
  return error;
}

/**
 * Whether git ran and exited with this status, such as 128 for "not a git repository" or "no
 * such file at that commit". False for every other failure, which callers pass on.
 */
export function exitedWith(error: unknown, status: number): boolean {
  return error instanceof Error && "code" in error && error.code === status;
}

/**
 * Whether the folder is the root of its own git repo. False for a folder inside another repo, such
 * as the made-up client in Dipper's own repo, which Dipper must never commit to.
 */
export async function isGitRoot(repoDir: string): Promise<boolean> {
  return (await revParseAtRoot(repoDir, [])) !== undefined;
}

/**
 * What `git rev-parse` prints for the arguments, one line each, when the folder is the root of its
 * own git repo; undefined when it isn't. Asking in the same git call saves a second one.
 */
export async function revParseAtRoot(
  repoDir: string,
  args: readonly string[],
): Promise<string[] | undefined> {
  // Git can't start in a missing folder, and fails the same way as when git itself is missing.
  const folder = await realpath(repoDir).catch(ifMissing(undefined));
  if (folder === undefined) {
    return undefined;
  }
  try {
    const printed = await git(repoDir, ["rev-parse", "--show-toplevel", ...args]);
    const [top = "", ...answers] = printed.trim().split("\n");
    return (await realpath(top)) === folder ? answers : undefined;
  } catch (error) {
    if (exitedWith(error, GIT_FATAL)) {
      return undefined;
    }
    throw error;
  }
}

/** Hold Git's index lock from the final clean check through the commit. Work
 * on its copy so unrelated staged files and the client's hooks are preserved. */
export async function withCleanIndex(
  repoDir: string,
  files: readonly string[],
  save: (index: string) => Promise<void>,
): Promise<void> {
  const path = (await git(repoDir, ["rev-parse", "--git-path", "index"])).trim();
  const index = resolve(repoDir, path);
  const lock = `${index}.lock`;
  try {
    await writeFile(lock, "", { flag: "wx" });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new CommandError("conflict", "Git is updating the index. Try again when it finishes.");
    }
    throw error;
  }
  try {
    // Open the index only after taking the lock: another process may have replaced it.
    // A new repo has none until its first add or commit, which git reads as an empty one.
    const held = await copyFile(index, lock).then(() => true, ifMissing(false));
    if (!held) {
      await git(repoDir, ["read-tree", "--empty"], { GIT_INDEX_FILE: lock });
    }
    const status = ["--no-optional-locks", "status", "--porcelain", "--", ...files];
    if (await git(repoDir, status, { GIT_INDEX_FILE: lock })) {
      throw new CommandError(
        "conflict",
        `${files.join(" and ")} has uncommitted changes. Save them separately, then preview again.`,
      );
    }
    await save(lock);
    await rename(lock, index);
  } catch (error) {
    await unlink(lock);
    throw error;
  }
}

interface Commit {
  readonly author: string;
  readonly message: string;
  readonly index?: string | undefined;
}

/** How many times a commit tries while someone's own git holds the repo's index. */
const INDEX_TRIES = 3;

/**
 * Commits these files' changes as one commit, authored by the person. Other changes, staged or not,
 * stay as they are. The repo's own commit hooks run. While git in another process, such as someone
 * working in the repo, holds the index, it waits a moment and tries again, a few times at most.
 */
export async function commitFiles(
  repoDir: string,
  files: readonly string[],
  commit: Commit,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await commitOnce(repoDir, files, commit);
      return;
    } catch (error) {
      if (attempt >= INDEX_TRIES || !indexHeld(error)) {
        throw error;
      }
      await delay(200 * attempt);
    }
  }
}

async function commitOnce(
  repoDir: string,
  files: readonly string[],
  commit: Commit,
): Promise<void> {
  const env = commit.index === undefined ? {} : { GIT_INDEX_FILE: commit.index };
  // A file git has never seen can't be named in a commit until it is in the index.
  await git(repoDir, ["add", "--intent-to-add", "--", ...files], env);
  await git(
    repoDir,
    [
      ...COMMITTER,
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      `--author=${commit.author} <${commit.author}>`,
      `--message=${commit.message}`,
      "--only",
      "--",
      ...files,
    ],
    env,
  );
}

/** The files the last commit doesn't hold, such as an app's that was copied in by hand. */
export async function neverCommitted(
  repoDir: string,
  files: readonly string[],
): Promise<readonly string[]> {
  if (files.length === 0 || !(await hasCommits(repoDir))) {
    return files;
  }
  const args = ["ls-tree", "-z", "--name-only", "HEAD", "--", ...files];
  const committed = new Set((await git(repoDir, args)).split("\0"));
  return files.filter((file) => !committed.has(file));
}

/** Whether git failed because another git process holds the index, as it does while it works. */
function indexHeld(error: unknown): boolean {
  return (
    error instanceof Error &&
    "stderr" in error &&
    typeof error.stderr === "string" &&
    /Unable to create '.*index\.lock': File exists/.test(error.stderr)
  );
}

/** A file's commits, from its first to its last. */
export interface CommitSpan {
  /** When the file's first commit was made. */
  readonly since: string;
  /** When the file's last commit was made. */
  readonly at: string;
  /** The author's name on the last commit. */
  readonly by: string;
}

/** Marks where each commit's line starts in commitSpans's log, between the files it changed. */
const COMMIT_MARK = "\x01";

/**
 * The first and last commits of every committed file under the path, which may name one file, read
 * with one walk of the history however many files there are. A file never committed has none.
 * `revisions` limits the walk, as `<commit>..<commit>` reads only the commits after the first.
 */
export async function commitSpans(
  repoDir: string,
  path: string,
  revisions = "HEAD",
): Promise<Map<string, CommitSpan>> {
  // -z keeps each name as git stores it. --cc names a merge's files only where it changed them
  // from every parent, the merges a file's own log lists.
  const format = `--format=${COMMIT_MARK}%aI%x09%an`;
  const log = ["--no-optional-locks", "log", format, "--name-only", "--cc", "-z"];
  const args = [...log, revisions, "--", path];
  const printed = await git(repoDir, args).catch(async (error: unknown) => {
    if (await hasCommits(repoDir)) {
      throw error;
    }
    return "";
  });
  return spansIn(printed);
}

/** Each file's span, from commitSpans's log: commits newest first, each with the files it changed. */
function spansIn(printed: string): Map<string, CommitSpan> {
  const spans = new Map<string, CommitSpan>();
  let commit = { at: "", by: "" };
  for (const field of printed.split("\0")) {
    const text = field.replace(/^\n/, "");
    if (text.startsWith(COMMIT_MARK)) {
      const [at = "", by = ""] = text.slice(COMMIT_MARK.length).split("\t");
      commit = { at: new Date(at).toISOString(), by };
    } else if (text !== "" && commit.by !== "") {
      // A file's first line is its last commit, and its last line its first.
      const last = spans.get(text) ?? commit;
      spans.set(text, { since: commit.at, at: last.at, by: last.by });
    }
  }
  return spans;
}

/** One commit of a file, as history lists it. */
export interface FileCommit {
  readonly commit: string;
  readonly at: string;
  /** The author's email: the person who published. */
  readonly by: string;
  readonly message: string;
}

/**
 * Each commit that changed the file, newest first. None where the folder keeps no history: it
 * isn't a git repo of its own, or has no commits yet.
 */
export async function fileLog(repoDir: string, file: string): Promise<FileCommit[]> {
  if (!(await isGitRoot(repoDir)) || !(await hasCommits(repoDir))) {
    return [];
  }
  const args = ["--no-optional-locks", "log", "--format=%H%x09%aI%x09%ae%x09%s", "--", file];
  const lines = (await git(repoDir, args)).split("\n").filter((line) => line !== "");
  return lines.map((line) => {
    const [commit = "", at = "", by = "", ...message] = line.split("\t");
    return { commit, at: new Date(at).toISOString(), by, message: message.join("\t") };
  });
}

/** The file's text at a commit, or undefined when the commit or the file there doesn't exist. */
export async function fileAt(
  repoDir: string,
  commit: string,
  file: string,
): Promise<string | undefined> {
  try {
    return await git(repoDir, ["show", `${commit}:${file}`]);
  } catch (error) {
    if (exitedWith(error, GIT_FATAL)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * The text of each file at its commit, asked for as "<commit>:<path>", in the same order, with
 * undefined where there is none. One git call reads them all, so a long history stays quick.
 */
export async function filesAt(
  repoDir: string,
  names: readonly string[],
): Promise<(string | undefined)[]> {
  if (names.length === 0) {
    return [];
  }
  const reading = run("git", ["cat-file", "--batch"], {
    cwd: repoDir,
    env: toolEnv("git"),
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT,
    encoding: "buffer",
  });
  // Git closes its input when it fails, and the call's own error then says why.
  reading.child.stdin?.on("error", () => undefined);
  reading.child.stdin?.end(names.map((name) => `${name}\n`).join(""));
  try {
    const { stdout } = await reading;
    return batchedTexts(stdout, names.length);
  } catch (error) {
    throw readable(error, "git cat-file");
  }
}

/** Each answer is a line, "<id> <type> <bytes>", then that many bytes and a line end, or one line alone. */
function batchedTexts(printed: Buffer, count: number): (string | undefined)[] {
  const texts: (string | undefined)[] = [];
  let at = 0;
  while (texts.length < count) {
    const end = printed.indexOf("\n", at);
    const bytes = / blob (\d+)$/u.exec(printed.toString("utf8", at, end))?.[1];
    at = end + 1;
    if (bytes === undefined) {
      texts.push(undefined);
    } else {
      texts.push(printed.toString("utf8", at, at + Number(bytes)));
      at += Number(bytes) + 1;
    }
  }
  return texts;
}

/** False in a repo made a moment ago, where git log fails instead of listing nothing. */
async function hasCommits(repoDir: string): Promise<boolean> {
  return (await headCommit(repoDir)) !== undefined;
}

/** The commit HEAD names, or undefined in a repo with no commits yet. */
export async function headCommit(repoDir: string): Promise<string | undefined> {
  try {
    return (await git(repoDir, ["rev-parse", "--verify", "--quiet", "HEAD"])).trim();
  } catch (error) {
    // --verify --quiet exits with 1, and prints nothing, when HEAD names no commit yet.
    if (exitedWith(error, 1)) {
      return undefined;
    }
    throw error;
  }
}

/** Whether the later commit follows on from the earlier one, so its history holds it. */
export async function isAncestor(
  repoDir: string,
  earlier: string,
  later: string,
): Promise<boolean> {
  try {
    await git(repoDir, ["merge-base", "--is-ancestor", earlier, later]);
    return true;
  } catch (error) {
    // Exit 1 means no. A commit git no longer has, as after a fresh copy of the repo, is fatal.
    if (exitedWith(error, 1) || exitedWith(error, GIT_FATAL)) {
      return false;
    }
    throw error;
  }
}
