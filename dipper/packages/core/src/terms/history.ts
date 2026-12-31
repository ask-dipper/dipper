// The terms a workspace kept in its repo before notes held them, with every version Git has, for
// the one import that turns them into notes. Nothing else reads them. Its errors name terms that
// only some people may read, so they are for an admin.
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { CommandError, ifMissing } from "../errors.ts";
import { canonical } from "../json.ts";
import { readLog, type Commit, type Log } from "../repo/context-log.ts";
import { repoText } from "../repo/files.ts";
import { headCommit, isGitRoot } from "../repo/git.ts";
import { checkTerm, OLD_TERMS_FILE, termFile, TERMS_DIR } from "./file.ts";
import { oldTerms } from "./old-file.ts";
import { Term } from "./term.ts";

interface LegacyVersion {
  readonly term: Term;
  /** When it was committed, and by which email. Missing for text that no commit holds. */
  readonly at?: string;
  readonly author?: string;
}

export interface LegacyTerm {
  readonly id: string;
  /** Oldest first. The last is what the files say now. */
  readonly versions: readonly LegacyVersion[];
  /** Some earlier versions are missing: one doesn't read, or the clone is shallow. */
  readonly incomplete?: true;
}

type Terms = ReadonlyMap<string, Term>;

/** What terms.yml says at a commit, parsed once however many terms look in it. */
type OldTermsAt = (commit: Commit, text: string) => Terms | undefined;

/**
 * Every term there is now, sorted by id, with its versions since it was last added. A removed term
 * isn't among them, and one made again under an old name has none of what the old one said. A
 * commit that left the term saying the same isn't a version. An earlier version that
 * doesn't read is left out and marked, as nobody can mend it. Throws when a file doesn't read now,
 * or Git fails.
 */
export async function legacyTerms(repoDir: string): Promise<LegacyTerm[]> {
  const [files, old] = await Promise.all([termFiles(repoDir), oldFile(repoDir)]);
  const now = new Map([...old, ...files]);
  for (const [id, term] of files) {
    const other = old.get(id);
    if (other !== undefined && canonical(other) !== canonical(term)) {
      throw new CommandError(
        "conflict",
        `${termFile(id)} and ${OLD_TERMS_FILE} say different things about ${id}. Keep one of them.`,
      );
    }
  }
  const log = now.size === 0 ? undefined : await wholeLog(repoDir);
  const oldTermsAt = parsedOnce();
  return [...now]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([id, term]) => {
      const { versions, complete } =
        log === undefined ? NOTHING : pastOf(log, id, old.has(id), oldTermsAt);
      return {
        id,
        versions: distinct([...versions.toReversed(), { term }]),
        ...(complete ? {} : { incomplete: true as const }),
      };
    });
}

/** The path comes first here and in the conflict above: the check before an update shows only that. */
const invalidFile = (file: string, problems: readonly string[]) =>
  new CommandError("invalid_file", `${file}: ${problems.join(" ")}`);

const NOT_A_FILE = "It must be a plain file in the workspace, not a link or a folder.";

async function termFiles(repoDir: string): Promise<Terms> {
  const folder = await lstat(join(repoDir, TERMS_DIR)).catch(ifMissing(undefined));
  if (folder === undefined) {
    return new Map();
  }
  if (!folder.isDirectory()) {
    throw invalidFile(TERMS_DIR, ["It must be a folder."]);
  }
  const entries = await readdir(join(repoDir, TERMS_DIR), { withFileTypes: true });
  const terms = await Promise.all(
    // A name that starts with a dot is the computer's own, such as .DS_Store.
    entries
      .filter(({ name }) => !name.startsWith("."))
      .map(async (entry) => {
        const file = `${TERMS_DIR}/${entry.name}`;
        const id = /^(.+)\.md$/u.exec(entry.name)?.[1];
        if (id === undefined || !entry.isFile()) {
          throw invalidFile(file, [id === undefined ? "Only terms go here." : NOT_A_FILE]);
        }
        const checked = checkTerm(id, (await repoText(repoDir, file)) ?? "");
        if ("problems" in checked) {
          throw invalidFile(file, checked.problems);
        }
        return [id, checked.value] as const;
      }),
  );
  return new Map(terms);
}

async function oldFile(repoDir: string): Promise<Terms> {
  const found = await lstat(join(repoDir, OLD_TERMS_FILE)).catch(ifMissing(undefined));
  if (found === undefined) {
    return new Map();
  }
  if (!found.isFile()) {
    throw invalidFile(OLD_TERMS_FILE, [NOT_A_FILE]);
  }
  const checked = oldTerms((await repoText(repoDir, OLD_TERMS_FILE)) ?? "");
  if ("problems" in checked) {
    throw invalidFile(OLD_TERMS_FILE, checked.problems);
  }
  const terms = checked.value;
  const wrong = terms.find((term) => !isTerm(term));
  if (wrong !== undefined) {
    throw invalidFile(OLD_TERMS_FILE, [
      `${wrong.id} has an id, name or definition that's too long or isn't allowed.`,
    ]);
  }
  return new Map(terms.map((term) => [term.id, term]));
}

/** The old file's own check has no limits on names and lengths, which came later. */
const isTerm = (term: Term): boolean => Value.Check(Term, term);

/** Undefined where the folder has no commits of its own, so there is no history to miss. */
async function wholeLog(repoDir: string): Promise<Log | undefined> {
  const log = await readLog(repoDir, [`:(glob)${TERMS_DIR}/*.md`, OLD_TERMS_FILE], true);
  if (log !== undefined) {
    return log;
  }
  const own = await lstat(join(repoDir, ".git")).catch(ifMissing(undefined));
  if (own === undefined) {
    return undefined;
  }
  // The reader says the same of a repo with no commits as of one that Git can't read.
  const empty = (await isGitRoot(repoDir)) && (await headCommit(repoDir)) === undefined;
  if (!empty) {
    throw new CommandError(
      "upstream",
      "Dipper couldn't read the workspace's Git history, so it can't tell what its terms said before.",
    );
  }
  return undefined;
}

/** Versions newest first, and whether they go back to where the term was added. */
interface Past {
  readonly versions: readonly LegacyVersion[];
  readonly complete: boolean;
}

const NOTHING: Past = { versions: [], complete: true };

/** From what the last commit left of the term back to where it was added. */
function pastOf(log: Log, id: string, inOldFile: boolean, oldTermsAt: OldTermsAt): Past {
  const versions: LegacyVersion[] = [];
  let complete = true;
  let seen = false;
  for (const [index, commit] of log.commits.entries()) {
    const change = commit.changes.get(termFile(id));
    if (change === undefined) {
      continue;
    }
    if (change.after === undefined) {
      break;
    }
    if (isCut(log, commit)) {
      return { versions, complete: false };
    }
    seen = true;
    const read = checkTerm(id, change.after);
    if ("problems" in read) {
      complete = false;
    } else {
      versions.push(versionIn(commit, read.value));
    }
    if (change.added) {
      const before = beforeFile(log, index, id, inOldFile, oldTermsAt);
      return {
        versions: [...versions, ...before.versions],
        complete: complete && before.complete,
      };
    }
  }
  // No commit has the file as it is now, so its term may have come from terms.yml without one.
  return seen ? { versions, complete: false } : oldPast(log, 0, id, oldTermsAt);
}

/** What terms.yml said, when the commit that added the term's file converted it or left it there. */
function beforeFile(
  log: Log,
  index: number,
  id: string,
  inOldFile: boolean,
  oldTermsAt: OldTermsAt,
): Past {
  const old = log.commits[index]?.changes.get(OLD_TERMS_FILE);
  if (old !== undefined && old.after === undefined) {
    return oldPast(log, index + 1, id, oldTermsAt);
  }
  return inOldFile ? oldPast(log, index, id, oldTermsAt) : NOTHING;
}

/** The term in terms.yml from this commit back to the one that added it there. */
function oldPast(log: Log, from: number, id: string, oldTermsAt: OldTermsAt): Past {
  const versions: LegacyVersion[] = [];
  for (const commit of log.commits.slice(from)) {
    const change = commit.changes.get(OLD_TERMS_FILE);
    if (change === undefined) {
      continue;
    }
    if (change.after === undefined) {
      break;
    }
    const terms = isCut(log, commit) ? undefined : oldTermsAt(commit, change.after);
    if (terms === undefined) {
      // Whether the term was there is unknown, so nothing before this is linked to it.
      return { versions, complete: false };
    }
    const term = terms.get(id);
    if (term === undefined) {
      break;
    }
    if (!isTerm(term)) {
      return { versions, complete: false };
    }
    versions.push(versionIn(commit, term));
    if (change.added) {
      break;
    }
  }
  return { versions, complete: true };
}

/** Where a shallow clone stops, which seems to add every file and may have changed none. */
const isCut = (log: Log, commit: Commit): boolean => log.shallow && commit.root;

const versionIn = ({ at, author }: Commit, term: Term): LegacyVersion => ({ term, at, author });

function parsedOnce(): OldTermsAt {
  const kept = new Map<Commit, Terms | undefined>();
  return (commit, text) => {
    if (!kept.has(commit)) {
      const checked = oldTerms(text);
      kept.set(
        commit,
        "problems" in checked ? undefined : new Map(checked.value.map((term) => [term.id, term])),
      );
    }
    return kept.get(commit);
  };
}

/** Without the versions that say the same as the one before them. */
const distinct = (versions: readonly LegacyVersion[]): LegacyVersion[] =>
  versions.filter(({ term }, index) => {
    const before = versions[index - 1];
    return before === undefined || canonical(before.term) !== canonical(term);
  });
