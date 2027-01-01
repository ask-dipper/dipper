// Automatic instructions with today's access checked on the current file and on each old version.
import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import type { ContextDocument } from "../chat/context-documents.ts";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { ifMissing } from "../errors.ts";
import { canonical } from "../json.ts";
import { currentCommit, readLog, type Commit, type Log } from "../repo/context-log.ts";
import { checkSkill, skillFile, titleFromName, type Skill } from "../skills/file.ts";
import { canRun } from "../skills/repo.ts";
import { SkillName } from "../skills/summary.ts";
import type { SubjectResolver } from "./subjects.ts";

interface Options {
  readonly history: boolean;
  readonly id?: string;
  readonly resolve: SubjectResolver;
  readonly unavailable: (reason: string) => void;
}

interface Content {
  readonly skill: Skill;
  readonly legacy: boolean;
}
type Read = Content | "invalid" | "other";

function skillContent(name: string, source: string): Read {
  const { skill: valid, legacy } = checkSkill(name, source);
  const skill = valid ?? legacy;
  if (!skill) {
    return "invalid";
  }
  return skill.activation === "automatic" ? { skill, legacy: valid === undefined } : "other";
}

/** One entry as it is now, which the viewer may read. */
interface Current {
  readonly name: string;
  readonly bytes: Buffer;
  readonly content: Content;
  readonly subjects: ContextDocument["subjects"];
}
/** Read Git only when the caller has access to an instruction today. */
export async function contextFiles(context: Context, options: Options): Promise<ContextDocument[]> {
  const { repoDir } = context;
  const names = await namesFor(repoDir, options.id);
  const reasons = new Set<string>();
  const read = await Promise.all(
    names.map(async (name) => currentOf(context, name, options.resolve, reasons)),
  );
  const open = read.filter((item) => item !== undefined);
  const paths = options.id === undefined ? [":(glob)skills/*/SKILL.md"] : names.map(skillFile);
  const log = open.length === 0 ? undefined : await availableLog(repoDir, paths, options.history);
  const batches = await Promise.all(
    open.map(async (current) => revisionsOf(context, current, log, options, reasons)),
  );
  for (const reason of reasons) {
    options.unavailable(reason);
  }
  return batches.flat();
}

// If an older blob is missing we can still identify the current commit from its name and blob ID.
async function availableLog(
  repoDir: string,
  paths: string[],
  history: boolean,
): Promise<Log | undefined> {
  try {
    return await readLog(repoDir, paths, history);
  } catch {
    return history ? availableLog(repoDir, paths, false) : undefined;
  }
}

async function namesFor(repoDir: string, id: string | undefined): Promise<string[]> {
  if (id !== undefined) {
    const name = id.startsWith("instruction:") ? id.slice("instruction:".length) : "";
    return Value.Check(SkillName, name) ? [name] : [];
  }
  const entries = await readdir(join(repoDir, "skills"), { withFileTypes: true }).catch(
    ifMissing<Dirent[]>([]),
  );
  return entries
    .filter((entry) => entry.isDirectory() && Value.Check(SkillName, entry.name))
    .map((entry) => entry.name)
    .toSorted();
}

async function currentOf(
  context: Context,
  name: string,
  resolve: SubjectResolver,
  reasons: Set<string>,
): Promise<Current | undefined> {
  const bytes = await currentBytes(context.repoDir, skillFile(name));
  if (bytes === undefined) {
    return undefined;
  }
  const content = bytes === null ? "invalid" : skillContent(name, bytes.toString("utf8"));
  if (bytes === null || content === "invalid") {
    reasons.add(`Some instructions can't be read. A developer can run workspace.validate.`);
    return undefined;
  }
  const subjects = content === "other" ? undefined : await permitted(context, content, resolve);
  if (content === "other" || subjects === undefined) {
    return undefined;
  }
  if (content.legacy) {
    reasons.add(
      "Some instructions are left out until a developer adds type: instruction and a title to them.",
    );
    return undefined;
  }
  return { name, bytes, content, subjects };
}

async function revisionsOf(
  context: Context,
  { name, bytes, content, subjects }: Current,
  log: Log | undefined,
  { history, resolve }: Options,
  reasons: Set<string>,
): Promise<ContextDocument[]> {
  // Found the same way with and without history, so what a search cites is what history lists.
  const latest = log && currentCommit(log, skillFile(name), bytes);
  // Where no commit holds what the file says now, its text names the revision.
  const revision =
    latest === undefined
      ? { revision: `content-${hashOf(skillKey(content.skill))}` }
      : provenance(latest);
  const published = documentOf(name, content, subjects, { ...revision, state: "published" });
  if (!history) {
    return [published];
  }
  const { reads, complete } =
    log === undefined || latest === undefined ? { reads: [], complete: false } : readsOf(log, name);
  if (!complete || reads.some(({ read }) => read === "invalid")) {
    reasons.add("Some older versions of instructions aren't available.");
  }
  const older = reads
    .slice(1)
    .flatMap(({ commit, read }) => (typeof read === "object" ? [{ commit, content: read }] : []));
  const replaced = await Promise.all(
    older.map(async ({ commit, content: old }) => {
      const seen = await permitted(context, old, resolve);
      return seen === undefined
        ? []
        : [documentOf(name, old, seen, { ...provenance(commit), state: "replaced" })];
    }),
  );
  return [published, ...replaced.flat()];
}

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
  { skill }: Content,
  resolve: SubjectResolver,
): Promise<ContextDocument["subjects"] | undefined> {
  const subjects = skill.applies?.subjects ?? [];
  if (!canRun(skill, person)) {
    return undefined;
  }
  const seen = (await Promise.all(subjects.map(resolve))).filter((each) => each !== undefined);
  return seen.length === subjects.length
    ? seen.map(({ kind, id, name }) => ({ kind, id, name }))
    : undefined;
}
function skillKey(skill: Skill) {
  const { text: _text, file: _file, ...declared } = skill;
  return canonical(declared);
}

function documentOf(
  name: string,
  { skill }: Content,
  subjects: ContextDocument["subjects"],
  revision: Pick<ContextDocument, "revision" | "state" | "at" | "author">,
): ContextDocument {
  return {
    id: `instruction:${name}`,
    type: "instruction",
    name,
    ...revision,
    subjects,
    title: skill.title ?? titleFromName(name),
    topics: [...(skill.topics ?? [])],
    aliases: [...(skill.aliases ?? [])],
    text: skill.instructions,
    description: skill.description,
    ...(skill.summary !== undefined && { summary: skill.summary }),
    source: "Skill",
    activation: "automatic",
    excerpt: "",
  };
}

const provenance = ({ revision, at, author }: Commit) => ({ revision, at, author });
interface Reading {
  readonly commit: Commit;
  readonly read: Read;
}
function readsOf(log: Log, name: string) {
  const reads: Reading[] = [];
  for (const commit of log.commits) {
    const change = commit.changes.get(skillFile(name));
    if (!change) {
      continue;
    }
    if (change.after === undefined || (log.shallow && commit.root)) {
      break;
    }
    reads.push({ commit, read: skillContent(name, change.after) });
    if (change.added) {
      return { reads, complete: true };
    }
  }
  return { reads, complete: false };
}
