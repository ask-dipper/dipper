// The contracts of Dipper Connectors releases, from this repo's tags, taken out with the function a
// client's restart uses. contract.test.ts holds Dipper to the releases up to NEWEST_CHECKED.
// contract.yml runs this file on the ones after it, so a connector release never fails a test that
// Dipper's own releases wait for.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "../repo/git.ts";
import { byVersion, OLDEST_TOOLKIT } from "../toolkit/releases.ts";
import { contractProblems } from "./contract.ts";

const DIPPER = fileURLToPath(new URL("../../../..", import.meta.url));
const REPO = join(DIPPER, "..");
// Released tags are immutable. Fetch releases from both sides of the library rename.
const TAGS = ["refs/tags/connectors-v*", "refs/tags/pipelines-v*"];

/** The newest Dipper Connectors release Dipper's unit tests cover. Raise it once contract.yml passes on it. */
const NEWEST_CHECKED = "8.2.0";

interface Releases {
  /** The last release Dipper refuses. */
  readonly tooOld: string;
  /** Those the unit tests cover, oldest first. */
  readonly checked: readonly string[];
  /** Those released since. */
  readonly newer: readonly string[];
}

/** Sorts connector releases by what Dipper promises of each. */
export function sortReleases(
  versions: readonly string[],
  oldest = OLDEST_TOOLKIT,
  newest = NEWEST_CHECKED,
): Releases {
  const releases = versions.toSorted(byVersion);
  const tooOld = releases.findLast((version) => byVersion(version, oldest) < 0);
  if (tooOld === undefined || !releases.includes(newest)) {
    throw new Error(
      "This clone lacks Dipper Connectors' release tags, whose contracts this reads. " +
        `Run git fetch --no-tags origin ${TAGS.map((tag) => `'${tag}:${tag}'`).join(" ")}`,
    );
  }
  if (!releases.includes(oldest)) {
    throw new Error(
      `OLDEST_TOOLKIT is ${oldest}, which Dipper Connectors hasn't released. Name a release, and list a job only a later toolkit has in JOBS_SINCE.`,
    );
  }
  return {
    tooOld,
    checked: releases.filter(
      (version) => byVersion(version, oldest) >= 0 && byVersion(version, newest) <= 0,
    ),
    newer: releases.filter((version) => byVersion(version, newest) > 0),
  };
}

/** The version of each release this clone has the tag of. */
export async function releasedVersions(): Promise<string[]> {
  const tags = await git(REPO, ["for-each-ref", "--format=%(refname:strip=2)", ...TAGS]);
  const versions = tags.split("\n").flatMap((tag) => {
    const version = /^(?:connectors|pipelines)-v(\d+\.\d+\.\d+)$/u.exec(tag)?.[1];
    return version === undefined ? [] : [version];
  });
  return [...new Set(versions)];
}

/** Puts a release's contract in the folder, and returns its path. */
export function takeOutContract(version: string, folder: string): string {
  const script = 'source "$0"; toolkit_files "$1" "$(toolkit_tag "$1" "$2")" "$3"';
  const args = [REPO, version, join(folder, version)];
  const { status, stderr } = spawnSync(
    "bash",
    ["-euo", "pipefail", "-c", script, "stack/toolkit.sh", ...args],
    { cwd: DIPPER, encoding: "utf8" },
  );
  if (status !== 0) {
    throw new Error(stderr);
  }
  return join(folder, version, "contract.json");
}

if (import.meta.main) {
  const work = mkdtempSync(join(tmpdir(), "dipper-contracts-"));
  try {
    const problems = await Promise.all(
      sortReleases(await releasedVersions()).newer.map(async (version) =>
        (await contractProblems(takeOutContract(version, work), version)).map(
          (problem) => `- ${version}: ${problem}`,
        ),
      ),
    );
    if (problems.flat().length > 0) {
      throw new Error(`Dipper can't use a released toolkit:\n${problems.flat().join("\n")}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
