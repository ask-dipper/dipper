// The Pipelines toolkit version a client pins, from toolkit.env in its repo, and the releases in
// Pipelines' CHANGELOG.md (concept/connectors.md#the-standard-library). Pipelines' release command
// refuses a version without a "## <version>" section there, so each release has one.
import { readFile } from "node:fs/promises";
import { CommandError } from "../errors.ts";
import { ifMissing, repoText } from "../repo/files.ts";

const PIN = /^TOOLKIT_VERSION=(\d+\.\d+\.\d+)[ \t]*$/mu;
const RELEASE = /^## (\d+\.\d+\.\d+)[ \t]*$/u;
const BREAKING = /^- Breaking:/mu;

/** One toolkit release, with its notes as Pipelines wrote them. */
export interface Release {
  readonly version: string;
  /** Whether a note starts with "Breaking:", which marks a change the client must act on. */
  readonly breaking: boolean;
  readonly notes: string;
}

/** The toolkit version the client repo pins, or undefined when it pins none. */
export async function pinnedVersion(repoDir: string): Promise<string | undefined> {
  return PIN.exec((await repoText(repoDir, "toolkit.env")) ?? "")?.[1];
}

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

/** Every release a changelog has a section for, oldest first. Other sections are left out. */
function releasesIn(changelog: string): Release[] {
  const sections = new Map<string, string[]>();
  let lines: string[] | undefined;
  for (const line of changelog.split(/\r?\n/u)) {
    if (line.startsWith("## ")) {
      const version = RELEASE.exec(line)?.[1];
      lines = version === undefined ? undefined : [];
      if (version !== undefined && lines !== undefined) {
        sections.set(version, lines);
      }
    } else {
      lines?.push(line);
    }
  }
  return [...sections.entries()]
    .map(([version, text]) => {
      const notes = text.join("\n").trim();
      return { version, breaking: BREAKING.test(notes), notes };
    })
    .toSorted((a, b) => byVersion(a.version, b.version));
}

/** The releases in the changelog at a path. */
export async function readReleases(path: string): Promise<Release[]> {
  const text = await readFile(path, "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    throw new CommandError(
      "not_set_up",
      "The toolkit's release notes aren't where DIPPER_PIPELINES_CHANGELOG says they are.",
    );
  }
  return releasesIn(text);
}
