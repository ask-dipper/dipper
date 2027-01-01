// A metric's published versions (concept/metrics.md#adding-a-metric). A cube's file holds many
// metrics, so this lists only the commits that changed the one asked for, and says what each changed
// from the two definitions, never from the commit's message, which can name other members. A metric is
// followed by its name in its file, so History starts again at a rename or a move to another file.
import { isDeepStrictEqual } from "node:util";
import { isRecord } from "../json.ts";
import { listed } from "../listed.ts";
import { cubesIn, type ModelCube, type ModelMember } from "../model/model.ts";
import { CommandError } from "../errors.ts";
import { filesAt, git, revParseAtRoot, type FileCommit } from "../repo/git.ts";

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

/** What a version of the file holds by the metric's name, or undefined when nobody can read it. */
function heldBefore(
  { cube, member }: MetricAt,
  file: string,
  text: string,
): MetricAt | "none" | undefined {
  const measures = readable(file, text);
  return (
    measures &&
    (measures.find((each) => each.cube === cube && each.member.name === member.name) ?? "none")
  );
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

/** One version, when it changed anything of the metric. */
function versionOf(by: FileCommit, now: MetricAt, was: MetricAt): MetricVersion[] {
  const parts = changedParts(was.member, now.member);
  return parts.length === 0 ? [] : [{ ...by, message: `Changed ${listed(parts)}`, metric: now }];
}

/**
 * Each published version of the metric in the model now, newest first. None where the client repo
 * keeps no history, or hasn't committed the metric yet.
 */
export async function metricVersions(repoDir: string, live: MetricAt): Promise<MetricVersion[]> {
  const { file } = live;
  const [head] = (await revParseAtRoot(repoDir, ["--revs-only", "HEAD"])) ?? [];
  if (head === undefined) {
    return [];
  }
  const commits = await commitsOf(repoDir, head, file);
  const texts = await filesAt(
    repoDir,
    commits.map(({ commit }) => `${commit}:${file}`),
  );
  const versions: MetricVersion[] = [];
  let by: FileCommit | undefined;
  let now = live;
  for (const [index, commit] of commits.entries()) {
    const text = texts[index];
    const was = text === undefined ? "none" : heldBefore(now, file, text);
    if (was === "none") {
      break;
    }
    // Nobody can read a broken version, so the commit that mended the file made its changes.
    if (was !== undefined) {
      versions.push(...(by === undefined ? [] : versionOf(by, now, was)));
      [by, now] = [commit, was];
    }
  }
  return by === undefined ? [] : [...versions, { ...by, message: "Added the metric", metric: now }];
}
