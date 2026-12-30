// The company context kept in the client repo, as context.search and its siblings read it: business
// terms and automatic instructions, with their past revisions from Git. Everything returned has
// passed today's access. The caller masks it before it matches, quotes or compares anything.
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import type { ContextDocument } from "../chat/context-documents.ts";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { canonical } from "../json.ts";
import { repoText } from "../repo/files.ts";
import { git, revParseAtRoot } from "../repo/git.ts";
import type { SubjectRef } from "../repo/subject.ts";
import { checkSkill, skillFile, titleFromName, type Skill } from "../skills/file.ts";
import { matchesAudience, deliveryNames } from "../access/audience.ts";
import { deliveryOf, type Delivery } from "../schema/document.ts";
import { canRun } from "../skills/repo.ts";
import { SkillName } from "../skills/summary.ts";
import { savedTerm, OLD_TERMS_FILE, termFile, TERMS_DIR } from "../terms/file.ts";
import { oldTerms } from "../terms/old-file.ts";
import { TermId, type Term } from "../terms/term.ts";
import type { SubjectResolver } from "./subjects.ts";

type FileKind = "term" | "instruction";

interface Options {
  /** Every revision the viewer may see, newest first for each entry. Otherwise only today's. */
  readonly history: boolean;
  readonly always?: boolean;
  /** One entry's full ID, such as term:stockist. */
  readonly id?: string;
  readonly resolve: SubjectResolver;
  readonly unavailable: (reason: string) => void;
}

/** What one revision of a file says. */
interface Content {
  readonly fields: Pick<
    ContextDocument,
    "title" | "topics" | "aliases" | "text" | "description" | "summary" | "termRevision"
  >;
  readonly subjects: readonly SubjectRef[];
  readonly delivery?: Delivery;
  readonly skill?: Skill;
  /** Written before its type of document had a title, so nothing follows it until it's converted. */
  readonly legacy: boolean;
  /** Everything the file declares, access included. Two readings with one key say the same. */
  readonly key: string;
}

/** `other` is a valid file of another sort: a skill that people start themselves. */
type Read = Content | "invalid" | "other";

interface Source {
  readonly plural: string;
  readonly label: string;
  readonly activation: ContextDocument["activation"];
  readonly file: (name: string) => string;
  readonly isName: (name: string) => boolean;
  readonly names: (repoDir: string) => Promise<string[]>;
  readonly paths: readonly string[];
  readonly read: (name: string, text: string) => Read;
}

const entriesIn = async (repoDir: string, dir: string): Promise<Dirent[]> =>
  readdir(join(repoDir, dir), { withFileTypes: true }).catch(ifMissing<Dirent[]>([]));

const SOURCES: Readonly<Record<FileKind, Source>> = {
  term: {
    plural: "terms",
    label: "Glossary",
    activation: "on_demand",
    file: termFile,
    isName: (name) => Value.Check(TermId, name),
    names: async (repoDir) =>
      (await entriesIn(repoDir, TERMS_DIR)).flatMap(({ name }) =>
        name.endsWith(".md") ? [name.slice(0, -".md".length)] : [],
      ),
    paths: [":(glob)terms/*.md", OLD_TERMS_FILE],
    read: (name, text) => {
      const checked = savedTerm(name, text);
      return "problems" in checked ? "invalid" : termContent(checked.value);
    },
  },
  instruction: {
    plural: "instructions",
    label: "Skill",
    activation: "automatic",
    file: skillFile,
    isName: (name) => Value.Check(SkillName, name),
    names: async (repoDir) =>
      (await entriesIn(repoDir, "skills")).flatMap((entry) =>
        entry.isDirectory() ? [entry.name] : [],
      ),
    paths: [":(glob)skills/*/SKILL.md"],
    read: skillContent,
  },
};

function termContent(term: Term): Content {
  const { title, topics = [], aliases = [], description } = term;
  return {
    fields: {
      title,
      topics: [...topics],
      aliases: [...aliases],
      text: description,
      ...(term.revision !== undefined && { termRevision: term.revision }),
    },
    subjects: [],
    legacy: false,
    key: canonical(term),
    delivery: deliveryOf(term),
  };
}

function skillContent(name: string, source: string): Read {
  const { skill: valid, legacy } = checkSkill(name, source);
  const skill = valid ?? legacy;
  if (skill === undefined) {
    return "invalid";
  }
  if (skill.activation !== "automatic") {
    return "other";
  }
  const { text: _text, file: _file, ...declared } = skill;
  return {
    fields: {
      title: skill.title ?? titleFromName(name),
      topics: [...(skill.topics ?? [])],
      aliases: [...(skill.aliases ?? [])],
      text: skill.instructions,
      description: skill.description,
      ...(skill.summary !== undefined && { summary: skill.summary }),
    },
    subjects: skill.applies?.subjects ?? [],
    skill,
    legacy: valid === undefined,
    key: canonical(declared),
  };
}

/** One entry as it is now, which the viewer may read. */
interface Current {
  readonly name: string;
  readonly bytes: Buffer;
  readonly content: Content;
  readonly subjects: ContextDocument["subjects"];
}

/**
 * The terms or automatic instructions the viewer may read, unmasked and with no excerpt. The caller
 * has just refreshed `context`, and `resolve` must come from the same reading of today's access. It
 * says nothing about what the viewer can't read, not even that it exists.
 */
export async function contextFiles(
  context: Context,
  type: FileKind,
  options: Options,
): Promise<ContextDocument[]> {
  const { repoDir } = context;
  const names = await namesFor(repoDir, type, options.id);
  const reasons = new Set<string>();
  if (type === "term" && (await hasOldTerms(repoDir))) {
    reasons.add(oldFormat("terms"));
  }
  const read = await Promise.all(
    names.map(async (name) => currentOf(context, type, name, options.resolve, reasons)),
  );
  const valid = read.filter((each) => each !== undefined);
  const open =
    options.always === true
      ? valid.filter((doc) => doc.content.delivery?.activation === "always")
      : valid;
  // Git is read only for entries the viewer may read today.
  const log = open.length === 0 ? undefined : await readLog(repoDir, type, options, names);
  const found = await Promise.all(
    open.map(async (current) => revisionsOf(context, type, current, log, options, reasons)),
  );
  for (const reason of reasons) {
    options.unavailable(reason);
  }
  return found.flat();
}

const oldFormat = (plural: string): string =>
  `Some ${plural} are still in an older format until context.upgrade converts them.`;

async function currentOf(
  context: Context,
  type: FileKind,
  name: string,
  resolve: SubjectResolver,
  reasons: Set<string>,
): Promise<Current | undefined> {
  const { plural, file, read } = SOURCES[type];
  const bytes = await currentBytes(context.repoDir, file(name));
  if (bytes === undefined) {
    return undefined;
  }
  const content = bytes === null ? "invalid" : read(name, bytes.toString("utf8"));
  if (bytes === null || content === "invalid") {
    reasons.add(`Some ${plural} can't be read. A developer can run workspace.validate.`);
    return undefined;
  }
  const subjects = content === "other" ? undefined : await permitted(context, content, resolve);
  if (content === "other" || subjects === undefined) {
    return undefined;
  }
  if (content.legacy) {
    reasons.add(oldFormat(plural));
    return undefined;
  }
  return { name, bytes, content, subjects };
}

async function revisionsOf(
  context: Context,
  type: FileKind,
  { name, bytes, content, subjects }: Current,
  log: Log | undefined,
  { history, resolve }: Options,
  reasons: Set<string>,
): Promise<ContextDocument[]> {
  // Found the same way with and without history, so what a search cites is what history lists.
  const latest = log && currentCommit(log, SOURCES[type].file(name), bytes);
  // Where no commit holds what the file says now, its text names the revision.
  const revision =
    latest === undefined ? { revision: `content-${hashOf(content.key)}` } : provenance(latest);
  const published = documentOf(type, name, content, subjects, { ...revision, state: "published" });
  if (!history) {
    return [published];
  }
  const { reads, complete } =
    log === undefined || latest === undefined
      ? { reads: [], complete: false }
      : readsOf(log, type, name);
  if (!complete || reads.some(({ read }) => read === "invalid")) {
    reasons.add(`Some older versions of ${SOURCES[type].plural} aren't available.`);
  }
  const older = reads
    .slice(1)
    .flatMap(({ commit, read }) => (typeof read === "object" ? [{ commit, content: read }] : []));
  const replaced = await Promise.all(
    older.map(async ({ commit, content: old }) => {
      const seen = await permitted(context, old, resolve);
      return seen === undefined
        ? []
        : [documentOf(type, name, old, seen, { ...provenance(commit), state: "replaced" })];
    }),
  );
  return [published, ...replaced.flat()];
}

/** Only a checked name ever becomes a path. */
async function namesFor(repoDir: string, type: FileKind, id: string | undefined) {
  const source = SOURCES[type];
  const prefix = `${type}:`;
  if (id === undefined) {
    return (await source.names(repoDir)).filter(source.isName).toSorted();
  }
  const name = id.startsWith(prefix) ? id.slice(prefix.length) : "";
  return source.isName(name) ? [name] : [];
}

const hasOldTerms = async (repoDir: string): Promise<boolean> =>
  (await repoText(repoDir, OLD_TERMS_FILE).catch(() => "")) !== undefined;

/**
 * What the file holds now. Undefined when there is none, and null when it can't be read or isn't a plain
 * file at that very path: a link could lead out of the repo, and a pipe never ends.
 */
async function currentBytes(repoDir: string, file: string): Promise<Buffer | null | undefined> {
  try {
    const [root, path] = await Promise.all([realpath(repoDir), realpath(join(repoDir, file))]);
    return path === join(root, file) && (await stat(path)).isFile() ? await readFile(path) : null;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT" ? undefined : null;
  }
}

/** Its subjects by today's names, or undefined unless the viewer may use it and see each one. */
async function permitted(
  { person }: Context,
  { skill, subjects, delivery }: Content,
  resolve: SubjectResolver,
): Promise<ContextDocument["subjects"] | undefined> {
  if (
    !matchesAudience(person, delivery?.audience) ||
    (skill !== undefined && !canRun(skill, person))
  ) {
    return undefined;
  }
  const seen = (await Promise.all(subjects.map(resolve))).filter((each) => each !== undefined);
  return seen.length === subjects.length
    ? seen.map(({ kind, id, name }) => ({ kind, id, name }))
    : undefined;
}

function documentOf(
  type: FileKind,
  name: string,
  { fields: { description, ...fields }, delivery }: Content,
  subjects: ContextDocument["subjects"],
  revision: Pick<ContextDocument, "revision" | "state" | "at" | "author">,
): ContextDocument {
  const { label, activation } = SOURCES[type];
  return {
    id: `${type}:${name}`,
    type,
    name,
    ...fields,
    ...(description === undefined ? {} : { description }),
    excerpt: "",
    subjects,
    source: label,
    activation,
    ...delivery,
    ...revision,
  };
}

/** One file in one commit. */
interface FileChange {
  /** Git's ID for what the commit left in the file: all zeros where it removed it. */
  readonly blob: string;
  /** The text itself. Missing where the commit removed the file, or history wasn't asked for. */
  readonly after?: string;
  readonly added: boolean;
}

interface Commit {
  readonly revision: string;
  readonly at: string;
  readonly author: string;
  /** The first commit, or where a shallow clone stops, which seems to add every file. */
  readonly root: boolean;
  readonly changes: Map<string, FileChange>;
}

interface Log {
  readonly commits: readonly Commit[];
  readonly shallow: boolean;
  readonly oldTerms: Map<Commit, ReadonlyMap<string, Term> | "invalid">;
}

const provenance = ({ revision, at, author }: Commit) => ({ revision, at, author });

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
 * this path. Undefined where the folder isn't its own Git repo, has no commits, or can't be read.
 */
async function readLog(
  repoDir: string,
  type: FileKind,
  { id, history }: Pick<Options, "history"> & { readonly id?: string | undefined },
  names: readonly string[],
  fallback = true,
): Promise<Log | undefined> {
  const source = SOURCES[type];
  const paths =
    id === undefined
      ? source.paths
      : [...names.map(source.file), ...source.paths.filter((path) => path === OLD_TERMS_FILE)];
  try {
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
    return { commits: commitsIn(printed), shallow: shallow === "true", oldTerms: new Map() };
  } catch {
    // Without past text, today's still answers under the revision a search cites, and the caller
    // hears that older versions are missing.
    return history && fallback ? readLog(repoDir, type, { id, history: false }, names) : undefined;
  }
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
function currentCommit(log: Log, file: string, bytes: Buffer): Commit | undefined {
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

/** One commit's reading of the entry. */
interface Reading {
  readonly commit: Commit;
  readonly read: Read;
}

interface Readings {
  /** Newest first. */
  readonly reads: readonly Reading[];
  /** Whether they go back to when the entry was made. */
  readonly complete: boolean;
}

/**
 * What each commit made of the file since it was last added, so one made again under an old name
 * never shows what the old one said. A commit that only reformats the file counts too, so a revision
 * cited before it can still be opened. A term goes on into terms.yml when the same commit converted
 * it.
 */
function readsOf(log: Log, type: FileKind, name: string): Readings {
  const { file, read } = SOURCES[type];
  const reads: Reading[] = [];
  for (const [at, commit] of log.commits.entries()) {
    const change = commit.changes.get(file(name));
    if (change === undefined) {
      continue;
    }
    if (change.after === undefined || (log.shallow && commit.root)) {
      break;
    }
    reads.push({ commit, read: read(name, change.after) });
    if (change.added) {
      const before = beforeFile(log, type, name, at);
      return { reads: [...reads, ...before.reads], complete: before.complete };
    }
  }
  return { reads, complete: false };
}

/** Every earlier term audience the history reader could open under a reused name. */
export async function earlierTermNames(
  repoDir: string,
  names: readonly string[],
): Promise<string[]> {
  if (names.length === 0) {
    return [];
  }
  const log = await readLog(repoDir, "term", { history: true }, names, false);
  if (!log || log.shallow) {
    throw new CommandError(
      "upstream",
      "Dipper couldn't check earlier term audiences. Check the workspace has its full Git history.",
    );
  }
  return names.flatMap((name) =>
    readsOf(log, "term", name).reads.flatMap(({ read }) =>
      typeof read === "object" && read.delivery ? deliveryNames(read.delivery) : [],
    ),
  );
}

/** What a term said in terms.yml, when the commit that added its file converted it. */
function beforeFile(log: Log, type: FileKind, name: string, at: number): Readings {
  const commit = log.commits[at];
  return type === "term" && commit !== undefined && converts(commit)
    ? oldReads(log, at + 1, name)
    : { reads: [], complete: true };
}

/** Whether the commit removed terms.yml. */
function converts({ changes }: Commit): boolean {
  const old = changes.get(OLD_TERMS_FILE);
  return old !== undefined && old.after === undefined;
}

/**
 * A term's versions in terms.yml, from this commit back to the one that added the term. Commits
 * that changed only other terms aren't versions of this one.
 */
function oldReads(log: Log, from: number, name: string): Readings {
  const reads: Reading[] = [];
  let last: Content | undefined;
  for (const commit of log.commits.slice(from)) {
    const change = commit.changes.get(OLD_TERMS_FILE);
    if (change === undefined) {
      continue;
    }
    const read = oldTermIn(log, commit, change, name);
    if (read === "unknown") {
      return { reads, complete: false };
    }
    if (read === undefined) {
      break;
    }
    if (last?.key === read.key) {
      // This commit already said the same, so the later one didn't change it.
      reads.pop();
    }
    last = read;
    reads.push({ commit, read });
    if (change.added) {
      break;
    }
  }
  return { reads, complete: true };
}

/**
 * What the commit's terms.yml says of the term, or undefined when it isn't there. Unknown when the
 * file doesn't read or a shallow clone stops there, so nothing before it is linked to the term.
 */
function oldTermIn(
  log: Log,
  commit: Commit,
  { after }: FileChange,
  name: string,
): Content | "unknown" | undefined {
  if (after === undefined) {
    return undefined;
  }
  const terms = log.shallow && commit.root ? "invalid" : termsIn(log, commit, after);
  if (terms === "invalid") {
    return "unknown";
  }
  const term = terms.get(name);
  return term && termContent(term);
}

/** Each commit's terms.yml, read once however many terms look in it. */
function termsIn({ oldTerms: kept }: Log, commit: Commit, text: string) {
  const found = kept.get(commit);
  if (found !== undefined) {
    return found;
  }
  const checked = oldTerms(text);
  const terms =
    "problems" in checked
      ? ("invalid" as const)
      : new Map(checked.value.map(({ term }) => [term.id, term]));
  kept.set(commit, terms);
  return terms;
}
