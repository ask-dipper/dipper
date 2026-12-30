// A metric's published versions (concept/metrics.md#adding-a-metric). A cube's file holds many
// metrics, so this lists only the commits that changed the one asked for, and says what each changed
// from the two definitions, never from the commit's message, which can name other members. A metric is
// followed by its ID through a rename or a move to another file. History stops where it was removed or
// replaced, as an app's does.
import { isDeepStrictEqual } from "node:util";
import { isRecord } from "../json.ts";
import { listed } from "../listed.ts";
import { cubesIn, type ModelCube, type ModelMember } from "../model/model.ts";
import { memberId, stored } from "../model/subject-ids.ts";
import { memberNode } from "../model/write.ts";
import { CommandError } from "../errors.ts";
import { exitedWith, filesAt, git, revParseAtRoot, type FileCommit } from "../repo/git.ts";

/** A metric as one version of its file defines it. */
export interface MetricAt {
  readonly file: string;
  readonly cube: string;
  readonly member: ModelMember;
}

/** One published version: its commit, what it changed, and the metric as it left it. */
export interface MetricVersion extends FileCommit {
  readonly metric: MetricAt;
}

/** The metric with its file's text, and the exact lines that define it there. */
interface Placed extends MetricAt {
  readonly lines: string;
}

/** The words for each part of a metric a version can change. Any other part of its own is its calculation. */
const PARTS: Readonly<Record<string, string>> = {
  name: "the name in queries",
  title: "the title",
  description: "the description",
  format: "the number format",
  public: "whether it can be queried",
  shown: "whether it can be queried",
};
const META_PARTS: Readonly<Record<string, string>> = {
  aliases: "the other names",
  better: "whether higher or lower is better",
  icon: "the icon",
  agent_note: "the note for the agent",
  unlisted: "whether it is listed",
  copy_of: "the metric it copies",
  pii: "whether it is personal data",
};
/** What Dipper keeps for itself, which no version is about. */
const OWN_MARKS = new Set(["subject_id", "made_in_dipper"]);

const metaOf = ({ meta }: ModelMember): Record<string, unknown> => (isRecord(meta) ? meta : {});

/** The keys whose values differ. */
export function differing(a: object, b: object): string[] {
  const [before, after] = [new Map(Object.entries(a)), new Map(Object.entries(b))];
  return [...new Set([...before.keys(), ...after.keys()])].filter(
    (key) => !isDeepStrictEqual(before.get(key), after.get(key)),
  );
}

/** The keys of the two metas that differ, past the marks Dipper keeps for itself. */
export const differingMeta = (a: ModelMember, b: ModelMember): string[] =>
  differing(metaOf(a), metaOf(b)).filter((key) => !OWN_MARKS.has(key));

/** What the change from one definition to the other changed, in words, each once. */
function changedParts(before: ModelMember, after: ModelMember): string[] {
  const own = differing(before, after)
    .filter((key) => key !== "meta")
    .map((key) => PARTS[key] ?? "the calculation");
  const meta = differingMeta(before, after).map((key) => META_PARTS[key] ?? "its other settings");
  return [...new Set([...own, ...meta])];
}

function measuresIn(file: string, text: string): MetricAt[] {
  return cubesIn(file, text).flatMap(({ cube }: { readonly cube: ModelCube }) =>
    (cube.measures ?? []).map((member) => ({ file, cube: cube.name, member })),
  );
}

/** The measures of a version of the file, or undefined for one that can't be read as cubes. */
function readable(file: string, text: string): MetricAt[] | undefined {
  try {
    return measuresIn(file, text);
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

const sameName = (a: MetricAt, b: MetricAt): boolean =>
  a.cube === b.cube && a.member.name === b.member.name;

/** The metric with its lines in the file, which say at once that a version didn't change it. */
function withLines(metric: MetricAt, text: string): Placed {
  const { cube, member } = metric;
  const { item } = memberNode(text, { place: { cube, list: "measures" }, name: member.name });
  const [start = 0, end = 0] = item.range ?? [];
  return { ...metric, lines: text.slice(start, end) };
}

/** What the version before holds of the metric. */
type Before =
  /** The metric, by its ID, or by its name from before metrics had IDs. */
  | { readonly found: Placed }
  /** Something by its name that may be another metric, so History can't go on. */
  | "unsure"
  | "none";

/** What an older version of the metric's file holds of it, or undefined when nobody can read it. */
function heldBefore(now: Placed, file: string, text: string): Before | undefined {
  const id = memberId(now.member);
  if (id === undefined) {
    const measures = readable(file, text);
    return measures && byName(now, measures, text);
  }
  // The same lines, ID and all, are the same metric, and save reading the whole file.
  if (now.lines !== "" && text.includes(now.lines)) {
    return { found: now };
  }
  const measures = readable(file, text);
  if (measures === undefined) {
    return undefined;
  }
  const byId = measures.filter(({ member }) => memberId(member) === id);
  const [same] = byId.length > 1 ? byId.filter((each) => sameName(each, now)) : byId;
  if (same !== undefined) {
    return { found: withLines(same, text) };
  }
  return byId.length > 0 ? "unsure" : byName(now, measures, text);
}

/** The same for a metric whose ID isn't in the version, which only its name can point to. */
function byName(now: Placed, measures: readonly MetricAt[], text: string): Before {
  const named = measures.find((each) => sameName(each, now));
  if (named === undefined) {
    return "none";
  }
  const [then, since] = [stored(named.member), stored(now.member)];
  // Adding IDs to a model that had none changes nothing else. With other changes, it may be new.
  const added = then === undefined && changedParts(named.member, now.member).length === 0;
  if (added || isDeepStrictEqual(then, since)) {
    return { found: withLines(named, text) };
  }
  // Another ID is another metric. One put in with other changes, or taken out, says nothing.
  return then === undefined || since === undefined ? "unsure" : "none";
}

/** Each commit that changed the file, newest first, against its first parent, back from `head`. */
async function commitsOf(repoDir: string, head: string, file: string): Promise<FileCommit[]> {
  const log = await git(repoDir, [
    "--no-optional-locks",
    "--literal-pathspecs",
    "log",
    "--no-color",
    "--no-notes",
    "--no-show-signature",
    "--first-parent",
    "--diff-merges=first-parent",
    "--no-renames",
    "--no-patch",
    "--format=%H%x09%aI%x09%ae",
    head,
    "--",
    file,
  ]);
  return log
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [commit = "", at = "", by = ""] = line.split("\t");
      return { commit, at: new Date(at).toISOString(), by, message: "" };
    });
}

/** The metric by its ID in another of the model's files, as the commit's first parent has them. */
async function movedFrom(
  repoDir: string,
  now: Placed,
  commit: string,
): Promise<{ readonly head: string; readonly metric: Placed } | undefined> {
  const id = memberId(now.member);
  // --revs-only prints nothing for the repo's first commit, which has no parent.
  const [head] = (await revParseAtRoot(repoDir, ["--revs-only", `${commit}^1`])) ?? [];
  if (id === undefined || head === undefined) {
    return undefined;
  }
  const files = (await filesNaming(repoDir, id, head)).filter((file) => file !== now.file);
  const texts = await filesAt(
    repoDir,
    files.map((file) => `${head}:${file}`),
  );
  const found = files.flatMap((file, index) => {
    const text = texts[index] ?? "";
    const measures = readable(file, text) ?? [];
    return measures
      .filter(({ member }) => memberId(member) === id)
      .map((metric) => withLines(metric, text));
  });
  const [metric] = found;
  return found.length === 1 && metric !== undefined ? { head, metric } : undefined;
}

/** The model's cube files that hold the text at the commit. */
async function filesNaming(repoDir: string, text: string, commit: string): Promise<string[]> {
  const args = ["grep", "--name-only", "-z", "--fixed-strings", "-e", text, commit];
  try {
    const printed = await git(repoDir, [...args, "--", "model/cubes"]);
    return printed
      .split("\0")
      .filter((line) => line !== "")
      .map((line) => line.slice(commit.length + 1))
      .filter((file) => /\.ya?ml$/u.test(file));
  } catch (error) {
    // Git's grep exits with 1 when nothing holds it.
    if (exitedWith(error, 1)) {
      return [];
    }
    throw error;
  }
}

/** Where one file's part of the history ended: before it the metric was elsewhere, or nowhere. */
interface Walked {
  readonly versions: MetricVersion[];
  /** The commit that brought the metric into the file, when it is worth looking for it elsewhere. */
  readonly arrived?: { readonly by: FileCommit; readonly metric: Placed };
}

const ADDED = "Added the metric";
const UNSURE = "The earliest version History can follow";

/** One version, when it changed anything of the metric. */
function versionOf(by: FileCommit, now: Placed, was: MetricAt): MetricVersion[] {
  const parts = changedParts(was.member, now.member);
  return parts.length === 0 ? [] : [{ ...by, message: `Changed ${listed(parts)}`, metric: now }];
}

/** The metric's versions in one file, back from the commit that left it as `start` says. */
async function walkFile(repoDir: string, head: string, start: Placed): Promise<Walked> {
  const { file } = start;
  const [last, ...older] = await commitsOf(repoDir, head, file);
  const texts = await filesAt(
    repoDir,
    older.map(({ commit }) => `${commit}:${file}`),
  );
  const versions: MetricVersion[] = [];
  let [by, now] = [last, start];
  for (const [index, commit] of older.entries()) {
    const text = texts[index];
    const was = text === undefined ? "none" : heldBefore(now, file, text);
    if (by === undefined || was === "none") {
      break;
    }
    if (was === "unsure") {
      return { versions: [...versions, { ...by, message: UNSURE, metric: now }] };
    }
    // Nobody can read a broken version, so the commit that mended the file made its changes.
    if (was !== undefined) {
      versions.push(...versionOf(by, now, was.found));
      [by, now] = [commit, was.found];
    }
  }
  return { versions, ...(by === undefined ? {} : { arrived: { by, metric: now } }) };
}

/** The metric as the commit has it, when it is there and is the one in the model now. */
async function published(
  repoDir: string,
  head: string,
  { file, cube, member }: MetricAt,
): Promise<Placed | undefined> {
  const [text] = await filesAt(repoDir, [`${head}:${file}`]);
  const there =
    text === undefined
      ? undefined
      : readable(file, text)?.find(
          (each) => each.cube === cube && each.member.name === member.name,
        );
  return text === undefined || there === undefined || memberId(there.member) !== memberId(member)
    ? undefined
    : withLines(there, text);
}

/**
 * Each published version of the metric in the model now, newest first. None where the client repo
 * keeps no history, or hasn't committed the metric yet.
 */
export async function metricVersions(repoDir: string, live: MetricAt): Promise<MetricVersion[]> {
  let [head] = (await revParseAtRoot(repoDir, ["--revs-only", "HEAD"])) ?? [];
  let from = head === undefined ? undefined : await published(repoDir, head, live);
  const versions: MetricVersion[] = [];
  while (head !== undefined && from !== undefined) {
    const { versions: here, arrived } = await walkFile(repoDir, head, from);
    versions.push(...here);
    if (arrived === undefined) {
      break;
    }
    const { by, metric } = arrived;
    const moved = await movedFrom(repoDir, metric, by.commit);
    versions.push(
      ...(moved === undefined
        ? [{ ...by, message: ADDED, metric }]
        : versionOf(by, metric, moved.metric)),
    );
    [head, from] = [moved?.head, moved?.metric];
  }
  return versions;
}
