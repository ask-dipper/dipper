// dipper.yml chooses a channel and publishes its notes (docs/release-policy.md). Only --cut
// changes VERSION and CHANGELOG.md, and empties changes/. The workflow commits, tags, pushes, and publishes.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { readVersion, versionProblems } from "./checks/changelog.ts";
import { breaking, entries, entryFiles, entryProblems, pendingSection } from "./checks/changes.ts";
import { ROOT } from "./checks/files.ts";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

/** Pushes never cut a version, even when entries are waiting for the scheduled run. */
export function channel(section: string, event: string): "nightly" | "stable" | "none" {
  if (event === "push") {
    return "nightly";
  }
  return (event === "schedule" || event === "workflow_dispatch") && section !== ""
    ? "stable"
    : "none";
}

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

/** The changelog with these entries under "## <version>", above every earlier version. */
export function cut(changelog: string, version: string, section: string): string {
  if (section === "") {
    throw new Error("changes/ has no entries, so there is nothing to release.");
  }
  const newest = changelog.search(/^## /mu);
  const start = newest === -1 ? changelog.length : newest;
  const rest = changelog.slice(start);
  return `${changelog.slice(0, start)}## ${version}\n\n${section}\n${rest === "" ? "" : `\n${rest}`}`;
}

/**
 * The GitHub release's notes: first whether a client moves to it with a restart alone, or which
 * entries need an upgrade step, then the version's changelog section.
 */
export function notes(
  version: string,
  section: string,
  restart = "pnpm client:restart <client>",
): string {
  const steps = entries(section).filter(needsStep);
  const move = `set \`DIPPER_VERSION=${version}\` in the client's \`dipper.env\` and run \`${restart}\``;
  if (steps.length === 0) {
    return `**Upgrade: restart only.** No change needs an upgrade step: ${move}.\n\n## Changes\n\n${section || "No unreleased entries."}\n`;
  }
  const list = steps.map((entry) => `- ${entry}`).join("\n");
  return `**Upgrade: needs steps.** Do each of these steps before the restart, unless it says to do it after. Then ${move}:\n\n${list}\n\n## Changes\n\n${section}\n`;
}

/** A moving tag needs both the tested revision and instructions to refresh just that tag. */
export function nightlyNotes(section: string, commit: string): string {
  return `Nightly at \`${commit}\` passed the checks selected for this push. It does not require the full stable release checks.

Use a Dipper launcher checkout that supports \`--nightly-commit\`. Update that checkout first if needed, not the running release directory.
Review any intervening stable releases. In the launcher checkout's \`dipper/\`, run
\`git fetch --no-tags origin +refs/tags/nightly:refs/tags/nightly\` and verify the tag points to this commit.

${notes("nightly", section, `pnpm client:restart <client> --nightly-commit ${commit}`)}`;
}

function release(notesPath: string): string {
  const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8");
  const files = entryFiles(ROOT);
  const section = pendingSection(files);
  const version = nextVersion(readVersion(read("VERSION")), entries(section));
  const released = cut(read("CHANGELOG.md"), version, section);
  const problems = [...files.flatMap(entryProblems), ...versionProblems(version, released)];
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }
  writeFileSync(resolve(ROOT, "VERSION"), `${version}\n`);
  writeFileSync(resolve(ROOT, "CHANGELOG.md"), released);
  for (const { path } of files) {
    rmSync(resolve(ROOT, path));
  }
  writeFileSync(notesPath, notes(version, section));
  return version;
}

if (import.meta.main) {
  const [mode, argument] = process.argv.slice(2);
  const section = () => pendingSection(entryFiles(ROOT));
  if (mode === "--channel" && argument !== undefined) {
    console.log(channel(section(), argument));
  } else if (mode === "--nightly-notes" && argument !== undefined) {
    console.log(nightlyNotes(section(), argument));
  } else if (mode === "--cut" && argument !== undefined) {
    console.log(release(resolve(argument)));
  } else {
    throw new Error("Use --channel <event>, --nightly-notes <commit>, or --cut <notes file>.");
  }
}
