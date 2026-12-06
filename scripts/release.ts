// `pnpm release`: tags the release this commit is, as docs/release-policy.md says. Run it on the
// merge commit of the release pull request, which set VERSION and renamed "## Unreleased" in
// CHANGELOG.md to that version. It checks both, then makes the annotated tag v<VERSION> here
// only: pushing the tag is the person's step.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { git as gitAtRoot, ROOT } from "./checks/files.ts";

/** What a release needs to know about the checkout. */
export interface Checkout {
  /** VERSION, trimmed. */
  readonly version: string;
  readonly changelog: string;
  /** No tracked or untracked change waits to be committed. */
  readonly clean: boolean;
  /** HEAD has two or more parents, as a pull request merged with a merge commit does. */
  readonly merge: boolean;
  /** The tag v<VERSION> exists already. */
  readonly tagged: boolean;
}

const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

/** Each "## " heading of the changelog and the text under it, in order. */
function sections(changelog: string): { heading: string; body: string }[] {
  return changelog
    .split(/^## /mu)
    .slice(1)
    .map((part) => {
      const end = part.indexOf("\n");
      const heading = (end === -1 ? part : part.slice(0, end)).trim();
      return { heading, body: end === -1 ? "" : part.slice(end + 1).trim() };
    });
}

function changelogProblems(version: string, changelog: string): string[] {
  const [unreleased, newest] = sections(changelog);
  if (unreleased?.heading !== "Unreleased") {
    return ['CHANGELOG.md starts with "## Unreleased", above every version.'];
  }
  const problems: string[] = [];
  if (unreleased.body !== "") {
    problems.push(
      '"## Unreleased" has entries. A release commit leaves it empty: move them under the version.',
    );
  }
  if (!sections(changelog).some((section) => section.heading === version)) {
    problems.push(`CHANGELOG.md has no "## ${version}" section.`);
  } else if (newest?.heading !== version) {
    problems.push(`"## ${version}" is not the newest section, right under "## Unreleased".`);
  } else if (newest.body === "") {
    problems.push(`"## ${version}" lists no changes.`);
  }
  return problems;
}

function checkoutProblems({ version, clean, merge, tagged }: Checkout): string[] {
  const problems: string[] = [];
  if (!clean) {
    problems.push("The checkout has uncommitted changes. Tag only what is committed.");
  }
  if (!merge) {
    problems.push(
      "HEAD is not a merge commit. Tag the merge commit of the release pull request, merged with a merge commit.",
    );
  }
  if (tagged) {
    problems.push(`v${version} exists already. Each version is released once.`);
  }
  return problems;
}

/** Why the checkout can't be tagged as a release, or nothing when it can. */
export function releaseProblems(checkout: Checkout): string[] {
  if (!SEMVER.test(checkout.version)) {
    return [`VERSION is ${checkout.version}, not MAJOR.MINOR.PATCH.`];
  }
  return [
    ...changelogProblems(checkout.version, checkout.changelog),
    ...checkoutProblems(checkout),
  ];
}

/** Tags the release in the repo at `dir`, and says how to push it. Throws when it can't. */
export function tagRelease(dir: string): string {
  const git = (...args: string[]) => gitAtRoot(["-C", dir, ...args], { quiet: true }).trim();
  const version = readFileSync(join(dir, "VERSION"), "utf8").trim();
  const changelog = readFileSync(join(dir, "CHANGELOG.md"), "utf8");
  const tag = `v${version}`;
  const problems = releaseProblems({
    version,
    changelog,
    clean: git("status", "--porcelain") === "",
    merge: git("rev-list", "--parents", "--max-count=1", "HEAD").split(" ").length > 2,
    tagged: git("tag", "--list", tag) !== "",
  });
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }
  const notes = sections(changelog).find((section) => section.heading === version)?.body ?? "";
  git("tag", "--annotate", tag, "--message", `Dipper ${version}\n\n${notes}`);
  const commit = git("rev-parse", "--short", `${tag}^{commit}`);
  return `Tagged ${tag} on ${commit}. Nothing was pushed. Push it with: git push origin ${tag}`;
}

if (import.meta.main) {
  try {
    console.log(tagRelease(ROOT));
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  }
}
