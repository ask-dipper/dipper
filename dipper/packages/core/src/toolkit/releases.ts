// The Dipper Connectors version a client pins, from toolkit.env in its repo, and the releases in
// Dipper Connectors' CHANGELOG.md (concept/connectors.md#the-standard-library). Dipper Connectors' release command
// refuses a version without a "## <version>" section there, so each release has one. A client may
// pin "nightly" instead, which carries the changes under "## Unreleased" beyond the newest release.
import { readFile } from "node:fs/promises";
import { ifMissing, repoText } from "../repo/files.ts";
import type { ConnectorsVersion, ToolkitRelease } from "./schema.ts";

const PIN = /^TOOLKIT_VERSION=(\d+\.\d+\.\d+|nightly)[ \t]*$/mu;
const RELEASE = /^## (\d+\.\d+\.\d+)[ \t]*$/u;
const BREAKING = /^- Breaking:/mu;
const STEP = /Upgrade\s+step:\s*(.*)/su;

/** The toolkit version the client repo pins, or undefined when it pins none. */
export async function pinnedVersion(repoDir: string): Promise<string | undefined> {
  return PIN.exec((await repoText(repoDir, "toolkit.env")) ?? "")?.[1];
}

/**
 * The oldest toolkit whose contract Dipper reads: the first whose jobs all carry a role
 * (JOB_ROLE_TAG). Raising it makes a client on an older one upgrade before it uses sources or loads.
 */
export const OLDEST_TOOLKIT = "7.3.0";

/** Orders versions oldest first, comparing each part as a number. */
export function byVersion(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  for (const [at, part] of (left ?? []).entries()) {
    const difference = part - (right?.[at] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** The pin that follows Dipper Connectors' nightly tag instead of a release. */
export const NIGHTLY = "nightly";

/**
 * Whether any note asks for more than moving the pin and restarting, by the rule Dipper Connectors
 * names its GitHub releases with: only a note that says "Upgrade step: none" asks for nothing.
 * "none, unless ..." and "none beyond ..." name a step, so "none" must end its clause.
 */
function needsSteps(notes: string): boolean {
  const entries = notes.split(/^- /mu).slice(1);
  return entries.some(
    (entry) =>
      entry.startsWith("Breaking:") || !/^none\s*(?:[.;]|$)/u.test(STEP.exec(entry)?.[1] ?? ""),
  );
}

/** Every release a changelog has a section for, oldest first, and its unreleased notes. */
function releasesIn(changelog: string): Releases {
  let unreleased: string[] = [];
  const sections = new Map<string, string[]>();
  let lines: string[] | undefined;
  for (const line of changelog.split(/\r?\n/u)) {
    if (line.startsWith("## ")) {
      const version = RELEASE.exec(line)?.[1];
      lines = version === undefined ? undefined : [];
      if (version !== undefined && lines !== undefined) {
        sections.set(version, lines);
      } else if (line.trim() === "## Unreleased") {
        lines = unreleased = [];
      }
    } else {
      lines?.push(line);
    }
  }
  const releases = [...sections.entries()]
    .map(([version, text]) => {
      const notes = text.join("\n").trim();
      return { version, breaking: BREAKING.test(notes), needsSteps: needsSteps(notes), notes };
    })
    .toSorted((a, b) => byVersion(a.version, b.version));
  return { releases, unreleased: unreleased.join("\n").trim() };
}

/** A changelog's releases, oldest first, and the notes under "## Unreleased". */
interface Releases {
  readonly releases: ToolkitRelease[];
  readonly unreleased: string;
}

/** The releases in the changelog at a path, or undefined when no file is there. */
export async function readReleases(path: string): Promise<Releases | undefined> {
  const text = await readFile(path, "utf8").catch(ifMissing(undefined));
  return text === undefined ? undefined : releasesIn(text);
}

/** What the changelog has beyond the pinned version, or undefined when it lacks that version. */
export function newerThan(
  pinned: string,
  { releases, unreleased }: Releases,
): ConnectorsVersion | undefined {
  if (pinned === NIGHTLY) {
    const latest = releases.at(-1)?.version;
    return { pinned, ...(latest === undefined ? {} : { latest }), newer: [], unreleased };
  }
  if (!releases.some(({ version }) => version === pinned)) {
    return undefined;
  }
  const newer = releases.filter(({ version }) => byVersion(version, pinned) > 0);
  return { pinned, latest: newer.at(-1)?.version ?? pinned, newer };
}
