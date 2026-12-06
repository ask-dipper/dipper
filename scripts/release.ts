// The release a push to main makes once it passes (docs/release-policy.md). check.yml runs it:
// `--pending` prints whether "## Unreleased" in CHANGELOG.md has entries, and `--cut <notes>`
// raises VERSION, moves the entries under the new version, writes the GitHub release's notes to
// <notes>, and prints the version. The workflow commits, tags, pushes, and publishes.
// `--notes <notes>` writes the notes of the release VERSION names, from its section, for a tag
// whose GitHub release is missing.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { readVersion, sections, versionProblems } from "./checks/changelog.ts";
import { ROOT } from "./checks/files.ts";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

function unreleased(changelog: string): string {
  const [first] = sections(changelog);
  if (first?.heading !== "Unreleased") {
    throw new Error('CHANGELOG.md starts with "## Unreleased", above every version.');
  }
  return first.body;
}

/** Whether "## Unreleased" has entries, so a passing push makes a release. */
export function pending(changelog: string): boolean {
  return unreleased(changelog) !== "";
}

/** The bullets of a changelog section, without their "- ", each with its wrapped lines. */
export function entries(section: string): string[] {
  return section
    .split(/^- /mu)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

const breaking = (entry: string) => entry.startsWith("Breaking:");

/** Whether an entry asks more of an upgrade than moving the pin and restarting. */
function needsStep(entry: string): boolean {
  const step = /Upgrade step:\s*(.*)$/su.exec(entry)?.[1]?.replace(/\s+/gu, " ");
  return breaking(entry) || (step !== "none." && step !== "none");
}

/**
 * The version after `version`, as docs/release-policy.md numbers it: below 1.0.0 a breaking
 * change raises the middle number and anything else the last, and from 1.0.0 on a breaking
 * change raises the first number and anything else the middle.
 */
export function nextVersion(version: string, changes: readonly string[]): string {
  const parts = SEMVER.exec(version);
  if (parts === null) {
    throw new Error(`VERSION is ${version}, not MAJOR.MINOR.PATCH.`);
  }
  const [major = 0, minor = 0, patch = 0] = parts.slice(1).map(Number);
  const broken = changes.some(breaking);
  const next = (numbers: readonly number[]) => numbers.map(String).join(".");
  if (major === 0) {
    return broken ? next([0, minor + 1, 0]) : next([0, minor, patch + 1]);
  }
  return broken ? next([major + 1, 0, 0]) : next([major, minor + 1, 0]);
}

/** The changelog with the Unreleased entries under "## <version>", below an empty Unreleased. */
export function cut(changelog: string, version: string): string {
  const body = unreleased(changelog);
  if (body === "") {
    throw new Error('"## Unreleased" is empty, so there is nothing to release.');
  }
  const start = changelog.search(/^## Unreleased$/mu);
  const next = changelog.indexOf("\n## ", start + 1);
  const rest = next === -1 ? "" : `\n${changelog.slice(next + 1)}`;
  return `${changelog.slice(0, start)}## Unreleased\n\n## ${version}\n\n${body}\n${rest}`;
}

/**
 * The GitHub release's notes: first whether a client moves to it with a restart alone, or which
 * entries need an upgrade step, then the version's changelog section.
 */
export function notes(version: string, section: string): string {
  const steps = entries(section).filter(needsStep);
  const move = `set \`DIPPER_VERSION=${version}\` in the client's \`dipper.env\` and run \`pnpm client:restart <client>\``;
  if (steps.length === 0) {
    return `**Upgrade: restart only.** No change needs an upgrade step: ${move}.\n\n## Changes\n\n${section}\n`;
  }
  const list = steps.map((entry) => `- ${entry}`).join("\n");
  return `**Upgrade: needs steps.** To move a client, ${move}, and do each of these steps when it says:\n\n${list}\n\n## Changes\n\n${section}\n`;
}

function release(notesPath: string): string {
  const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8");
  const changelog = read("CHANGELOG.md");
  const section = unreleased(changelog);
  const version = nextVersion(readVersion(read("VERSION")), entries(section));
  const released = cut(changelog, version);
  const problems = versionProblems(version, released);
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }
  writeFileSync(resolve(ROOT, "VERSION"), `${version}\n`);
  writeFileSync(resolve(ROOT, "CHANGELOG.md"), released);
  writeFileSync(notesPath, notes(version, section));
  return version;
}

/** Writes the notes of the release VERSION names, from its changelog section. */
function releasedNotes(notesPath: string): void {
  const version = readVersion(readFileSync(resolve(ROOT, "VERSION"), "utf8"));
  const changelog = readFileSync(resolve(ROOT, "CHANGELOG.md"), "utf8");
  const section = sections(changelog).find(({ heading }) => heading === version);
  if (section === undefined) {
    throw new Error(`CHANGELOG.md has no "## ${version}" section.`);
  }
  writeFileSync(notesPath, notes(version, section.body));
}

if (import.meta.main) {
  const [mode, notesPath] = process.argv.slice(2);
  if (mode === "--pending") {
    console.log(String(pending(readFileSync(resolve(ROOT, "CHANGELOG.md"), "utf8"))));
  } else if (mode === "--cut" && notesPath !== undefined) {
    console.log(release(resolve(notesPath)));
  } else if (mode === "--notes" && notesPath !== undefined) {
    releasedNotes(resolve(notesPath));
  } else {
    console.error("Use --pending, --cut <notes file>, or --notes <notes file>.");
    process.exitCode = 1;
  }
}
