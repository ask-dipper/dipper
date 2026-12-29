// The Dipper Connectors version a client pins, from toolkit.env in its repo, and the releases in
// Dipper Connectors' CHANGELOG.md (concept/connectors.md#the-standard-library). Dipper Connectors' release command
// refuses a version without a "## <version>" section there, so each release has one. A client may
// pin "nightly" instead, which carries the changes under "## Unreleased" beyond the newest release.
import { readFile } from "node:fs/promises";
import { repoText } from "../repo/files.ts";
import { ifMissing } from "../errors.ts";
import { parseReleaseNotes } from "./notes.ts";
import type { ConnectorsVersion, DipperVersion, ToolkitRelease } from "./schema.ts";

const PIN = /^TOOLKIT_VERSION=(\d+\.\d+\.\d+|nightly)[ \t]*$/mu;
const DIPPER_PIN = /^DIPPER_VERSION=(\d+\.\d+\.\d+|nightly)[ \t]*$/mu;
const RELEASE = /^## (\d+\.\d+\.\d+)[ \t]*$/u;
const STEP = /Upgrade\s+step:\s*(\S+)/u;

/** The toolkit version the client repo pins, or undefined when it pins none. */
export async function pinnedVersion(repoDir: string): Promise<string | undefined> {
  return PIN.exec((await repoText(repoDir, "toolkit.env")) ?? "")?.[1];
}

/** The Dipper version the client repo pins in dipper.env, or undefined when it pins none. */
export async function pinnedDipperVersion(repoDir: string): Promise<string | undefined> {
  return DIPPER_PIN.exec((await repoText(repoDir, "dipper.env")) ?? "")?.[1];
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
 */
function needsSteps(notes: string): boolean {
  const entries = notes.split(/^- /mu).slice(1);
  return entries.some(
    (entry) => entry.startsWith("Breaking:") || !/^none\b/u.test(STEP.exec(entry)?.[1] ?? ""),
  );
}

/** Builds a structured release entry from its version and markdown bullet notes. */
export function buildRelease(version: string, notes: string): ToolkitRelease {
  const trimmed = notes.trim();
  const changes = parseReleaseNotes(trimmed);
  return {
    version,
    breaking: changes.some((each) => each.breaking),
    needsSteps: needsSteps(trimmed),
    notes: trimmed,
  };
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
    .map(([version, text]) => buildRelease(version, text.join("\n")))
    .toSorted((a, b) => byVersion(a.version, b.version));
  return { releases, unreleased: unreleased.join("\n").trim() };
}

/** A changelog's releases, oldest first, and the notes under "## Unreleased". */
export interface Releases {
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

/** Whether a running or pinned version string refers to a nightly build. */
const isNightly = (version: string): boolean =>
  version === NIGHTLY || version.startsWith(`${NIGHTLY}-`);

function nightlyDipper(base: DipperVersion, { releases, unreleased }: Releases): DipperVersion {
  const latest = releases.at(-1)?.version;
  return {
    ...base,
    ...(latest === undefined ? {} : { latest }),
    newer: [],
    ...(unreleased === "" ? {} : { unreleased }),
  };
}

/**
 * Compares a running Dipper version against known releases. When `allowOlder` is true (as with a
 * paginated GitHub Releases list), versions older than the oldest fetched release still report all
 * fetched releases as newer.
 */
export function dipperNewerThan(
  running: string,
  pinned: string | undefined,
  known: Releases,
  allowOlder = false,
): DipperVersion | undefined {
  const base: DipperVersion = pinned === undefined ? { running } : { running, pinned };
  if (isNightly(running)) {
    return nightlyDipper(base, known);
  }
  if (!allowOlder && !known.releases.some(({ version }) => version === running)) {
    return undefined;
  }
  const newer = known.releases.filter(({ version }) => byVersion(version, running) > 0);
  return { ...base, latest: newer.at(-1)?.version ?? running, newer };
}

/**
 * Compares a pinned Connectors version against fetched GitHub releases, allowing versions older
 * than the fetched window to still list newer releases.
 */
export function connectorsNewerThan(
  pinned: string,
  { releases, unreleased }: Releases,
): ConnectorsVersion {
  if (pinned === NIGHTLY) {
    const latest = releases.at(-1)?.version;
    return { pinned, ...(latest === undefined ? {} : { latest }), newer: [], unreleased };
  }
  const newer = releases.filter(({ version }) => byVersion(version, pinned) > 0);
  return { pinned, latest: newer.at(-1)?.version ?? pinned, newer };
}
