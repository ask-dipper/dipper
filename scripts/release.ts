// `pnpm release`: tags the release this commit is, as docs/release-policy.md says. Run it on the
// merge commit of the release pull request, which set VERSION and renamed "## Unreleased" in
// CHANGELOG.md to that version. It checks both, then makes the annotated tag v<VERSION> here
// only: pushing the tag is the person's step.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sections, versionProblems } from "./checks/changelog.ts";
import { git as gitAtRoot, ROOT } from "./checks/files.ts";

/** What a release needs to know about the checkout. */
export interface Checkout {
  /** VERSION without its line ends. */
  readonly version: string;
  readonly changelog: string;
  /** No tracked or untracked change waits to be committed. */
  readonly clean: boolean;
  /** HEAD has two or more parents, as a pull request merged with a merge commit does. */
  readonly merge: boolean;
  /** HEAD changed VERSION from its first parent, as the release pull request's merge does. */
  readonly bumped: boolean;
  /** The tag v<VERSION> exists already. */
  readonly tagged: boolean;
}

const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

function checkoutProblems({ version, clean, merge, bumped, tagged }: Checkout): string[] {
  const problems: string[] = [];
  if (!clean) {
    problems.push("The checkout has uncommitted changes. Tag only what is committed.");
  }
  if (!merge) {
    problems.push(
      "HEAD is not a merge commit. Tag the merge commit of the release pull request, merged with a merge commit.",
    );
  }
  if (merge && !bumped) {
    problems.push(
      "HEAD did not change VERSION from its first parent, so it merged something after the release. Check out the release pull request's merge commit.",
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
  return [...versionProblems(checkout.version, checkout.changelog), ...checkoutProblems(checkout)];
}

/** Tags the release in the repo at `dir`, and says how to push it. Throws when it can't. */
export function tagRelease(dir: string): string {
  const git = (...args: string[]) => gitAtRoot(["-C", dir, ...args], { quiet: true }).trim();
  // Only line ends are dropped, as pnpm client:restart reads the tag's VERSION.
  const version = readFileSync(join(dir, "VERSION"), "utf8").replace(/\n+$/u, "");
  const changelog = readFileSync(join(dir, "CHANGELOG.md"), "utf8");
  const tag = `v${version}`;
  const before = (() => {
    try {
      return git("show", "HEAD^1:VERSION");
    } catch {
      // The first parent has no VERSION, as before the first release.
      return undefined;
    }
  })();
  const problems = releaseProblems({
    version,
    changelog,
    clean: git("status", "--porcelain") === "",
    merge: git("rev-list", "--parents", "--max-count=1", "HEAD").split(" ").length > 2,
    bumped: before !== version,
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
