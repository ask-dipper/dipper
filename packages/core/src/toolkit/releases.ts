// The Pipelines toolkit version a client pins, from toolkit.env in its repo, and the releases in
// Pipelines' CHANGELOG.md (concept/connectors.md#the-standard-library). Pipelines' release command
// refuses a version without a "## <version>" section there, so each release has one. A client may
// pin "nightly" instead, which carries the changes under "## Unreleased" beyond the newest release.
import { readFile } from "node:fs/promises";
import { CommandError } from "../errors.ts";
import { ifMissing, repoText } from "../repo/files.ts";

const PIN = /^TOOLKIT_VERSION=(\d+\.\d+\.\d+|nightly)[ \t]*$/mu;
const RELEASE = /^## (\d+\.\d+\.\d+)[ \t]*$/u;
const BREAKING = /^- Breaking:/mu;

/** One toolkit release, with its notes as Pipelines wrote them. */
interface Release {
  readonly version: string;
  /** Whether a note starts with "Breaking:", which marks a change the client must act on. */
  readonly breaking: boolean;
  readonly notes: string;
}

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

/** The pin that follows Pipelines' nightly tag instead of a release. */
export const NIGHTLY = "nightly";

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
      return { version, breaking: BREAKING.test(notes), notes };
    })
    .toSorted((a, b) => byVersion(a.version, b.version));
  return { releases, unreleased: unreleased.join("\n").trim() };
}

/** A changelog's releases, oldest first, and the notes under "## Unreleased". */
interface Releases {
  readonly releases: Release[];
  readonly unreleased: string;
}

/** The releases in the changelog at a path. */
export async function readReleases(path: string): Promise<Releases> {
  const text = await readFile(path, "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    throw new CommandError(
      "not_set_up",
      "The toolkit's release notes aren't where DIPPER_PIPELINES_CHANGELOG says they are.",
    );
  }
  return releasesIn(text);
}
