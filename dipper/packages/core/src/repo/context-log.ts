// Git revisions shared by automatic instruction history and the legacy definition import.
import { createHash } from "node:crypto";
import { git, revParseAtRoot } from "./git.ts";

/** One file in one commit. */
interface FileChange {
  /** Git's ID for what the commit left in the file: all zeros where it removed it. */
  readonly blob: string;
  /** The text itself. Missing where the commit removed the file, or history wasn't asked for. */
  readonly after?: string;
  readonly added: boolean;
}

export interface Commit {
  readonly revision: string;
  readonly at: string;
  readonly author: string;
  /** The first commit, or where a shallow clone stops, which seems to add every file. */
  readonly root: boolean;
  readonly changes: Map<string, FileChange>;
}

export interface Log {
  readonly commits: readonly Commit[];
  readonly shallow: boolean;
}

/** More lines than any file here has, so each diff holds the whole file. */
const WHOLE_FILE = "--unified=1000000";

/** Which files each commit changed and Git's IDs for them, without opening any past version. */
const NAMES_ONLY = ["--raw", "--no-abbrev"];

/** Each changed file's whole text too. */
const WITH_TEXT = [
  "--patch",
  WHOLE_FILE,
  "--full-index",
  "--no-ext-diff",
  "--no-textconv",
  "--text",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];

/**
 * Every commit to these files, from one Git process however many there are. Past text is read only
 * for history. Merges compare to their first parent, as another branch may have had another file at
 * this path. Undefined where the folder isn't its own Git repo or has no HEAD. A failed log throws.
 */
export async function readLog(
  repoDir: string,
  paths: readonly string[],
  history: boolean,
): Promise<Log | undefined> {
  const [shallow, head] =
    (await revParseAtRoot(repoDir, ["--is-shallow-repository", "HEAD"])) ?? [];
  if (head === undefined) {
    return undefined;
  }
  // Each option undoes a setting of the machine's or the repo's that changes what Git prints.
  const printed = await git(repoDir, [
    "--no-optional-locks",
    "-c",
    "diff.suppressBlankEmpty=false",
    "-c",
    "log.follow=false",
    "-c",
    "log.showRoot=true",
    "log",
    "--no-color",
    "--no-notes",
    "--no-show-signature",
    "--first-parent",
    "--diff-merges=first-parent",
    "--no-renames",
    ...(history ? WITH_TEXT : NAMES_ONLY),
    "--format=%x00%H%x09%aI%x09%ae%x09%P",
    head,
    "--",
    ...paths,
  ]);
  return { commits: commitsIn(printed), shallow: shallow === "true" };
}

/** A line of a file always follows a space, + or -, so no text in one can pass for a header. */
function commitsIn(printed: string): Commit[] {
  return `\n${printed}`.split("\n\0").slice(1).map(commitIn);
}

function commitIn(record: string): Commit {
  const [start = "", ...diffs] = record.split("\ndiff --git ");
  const [header = "", ...raw] = start.split("\n");
  const [revision = "", at = "", author = "", parents = ""] = header.split("\t");
  // Of two diffs for one path, as when a link becomes a file, the later one says what it left.
  const changes = new Map([...raw.flatMap(rawChange), ...diffs.flatMap(diffChange)]);
  return { revision, at: new Date(at).toISOString(), author, root: parents === "", changes };
}

/** A line of --raw as its path and change. None when only the file's mode changed. */
function rawChange(line: string): [string, FileChange][] {
  if (!line.startsWith(":")) {
    return [];
  }
  const [modes = "", path = ""] = line.split("\t");
  const [, , before = "", blob = "", status = ""] = modes.split(" ");
  return status === "M" && before === blob
    ? []
    : [[path, { blob, added: status === "A" || status === "T" }]];
}

/** One file's diff as its path and change. A path Git quotes isn't one a checked name makes. */
function diffChange(diff: string): [string, FileChange][] {
  const lines = diff.split("\n");
  const path = / b\/(\S+)$/u.exec(lines[0] ?? "")?.[1];
  const change = changeIn(lines);
  return path === undefined || change === undefined ? [] : [[path, change]];
}

/** What one file's diff leaves in it. Undefined when only its mode changed. */
function changeIn(diff: readonly string[]): FileChange | undefined {
  const hunk = diff.findIndex((line) => line.startsWith("@@ "));
  const headers = hunk === -1 ? diff : diff.slice(0, hunk);
  const index = headers.find((line) => line.startsWith("index "));
  const blob = /\.\.([0-9a-f]+)/u.exec(index ?? "")?.[1];
  if (blob === undefined) {
    return undefined;
  }
  if (headers.some((line) => line.startsWith("deleted file mode "))) {
    return { blob, added: false };
  }
  const added = headers.some((line) => line.startsWith("new file mode "));
  if (hunk === -1) {
    return { blob, added, after: "" };
  }
  const lines = diff.slice(hunk + 1);
  const after = lines.flatMap((line, at) => {
    if (!line.startsWith(" ") && !line.startsWith("+")) {
      return [];
    }
    // Git's note under a file's last line, that no newline ends it.
    return [line.slice(1), ...(lines[at + 1]?.startsWith("\\") === true ? [] : ["\n"])];
  });
  return { blob, added, after: after.join("") };
}

/**
 * The last commit to the file, if what it left there is what the file holds now. Not one where a
 * shallow clone stops, which may not have changed the file at all.
 */
export function currentCommit(log: Log, file: string, bytes: Buffer): Commit | undefined {
  const commit = log.commits.find(({ changes }) => changes.has(file));
  const blob = commit?.changes.get(file)?.blob;
  if (commit === undefined || blob === undefined || (log.shallow && commit.root)) {
    return undefined;
  }
  return blob === blobId(bytes, blob.length) ? commit : undefined;
}

/** Git's own ID for a file with these bytes, in the hash the repo uses. */
const blobId = (bytes: Buffer, length: number): string =>
  createHash(length === 64 ? "sha256" : "sha1")
    .update(`blob ${String(bytes.length)}\0`)
    .update(bytes)
    .digest("hex");
