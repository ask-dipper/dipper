// `pnpm release` on a made-up repo in a temporary folder: a release pull request merged with a
// merge commit, which it tags.
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { releaseProblems, tagRelease } from "./release.ts";

const CHANGELOG = `# Changelog

## Unreleased

## 1.1.0

- Breaking: \`query.run\` takes \`measures\` only. Upgrade step: none for people; scripts rename
  \`metrics\` to \`measures\`.

## 1.0.0

- The first release. Upgrade step: none.
`;

const RELEASED = {
  version: "1.1.0",
  changelog: CHANGELOG,
  clean: true,
  merge: true,
  bumped: true,
  tagged: false,
};

describe("releaseProblems", () => {
  it("passes a release merge commit", () => {
    expect(releaseProblems(RELEASED)).toEqual([]);
  });

  it.each([
    [{ version: "1.1" }, /VERSION is 1\.1, not MAJOR\.MINOR\.PATCH/u],
    [{ version: "01.1.0" }, /not MAJOR\.MINOR\.PATCH/u],
    [{ version: "1.2.0" }, /no "## 1\.2\.0" section/u],
    [{ version: "1.0.0" }, /"## 1\.0\.0" is not the newest section/u],
    [{ changelog: CHANGELOG.replace("## Unreleased\n", "") }, /starts with "## Unreleased"/u],
    [{ changelog: CHANGELOG.replace("## Unreleased\n", "## Unreleased\n\n- New.\n") }, /empty/u],
    [{ changelog: CHANGELOG.replace(/- Breaking:[^#]+/u, "") }, /lists no changes/u],
    [{ clean: false }, /uncommitted changes/u],
    [{ merge: false }, /merge commit/u],
    [{ bumped: false }, /did not change VERSION/u],
    [{ version: "1.1.0 " }, /not MAJOR\.MINOR\.PATCH/u],
    [{ tagged: true }, /v1\.1\.0 exists already/u],
  ])("refuses %o", (change, problem) => {
    expect(releaseProblems({ ...RELEASED, ...change }).join("\n")).toMatch(problem);
  });
});

describe("tagRelease", () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      { encoding: "utf8" },
    ).trim();

  beforeEach(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), "dipper-release-")));
    git("init", "--quiet", "--initial-branch=main");
    // The tag is made without the -c settings above, so the repo carries who makes it.
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    await writeFile(join(repo, "VERSION"), "1.0.0\n");
    await writeFile(join(repo, "CHANGELOG.md"), CHANGELOG.replace(/## 1\.1\.0[^#]+/u, ""));
    git("add", ".");
    git("commit", "--quiet", "--message=Release 1.0.0");
    git("switch", "--quiet", "--create", "release-1.1.0");
    await writeFile(join(repo, "VERSION"), "1.1.0\n");
    await writeFile(join(repo, "CHANGELOG.md"), CHANGELOG);
    git("commit", "--quiet", "--all", "--message=Release 1.1.0");
    git("switch", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", "--message=Merge the 1.1.0 release", "release-1.1.0");
  });

  it("tags the merge commit with an annotated tag and its notes, and pushes nothing", () => {
    expect(tagRelease(repo)).toMatch(/Tagged v1\.1\.0 .*git push origin v1\.1\.0/su);
    expect(git("cat-file", "-t", "v1.1.0")).toBe("tag");
    expect(git("rev-parse", "v1.1.0^{commit}")).toBe(git("rev-parse", "HEAD"));
    const notes = git("tag", "--list", "--format=%(contents)", "v1.1.0");
    expect(notes).toMatch(/^Dipper 1\.1\.0\n\n- Breaking: `query\.run` takes/u);
  });

  it("refuses a later merge, which didn't change VERSION", async () => {
    git("switch", "--quiet", "--create", "docs");
    await writeFile(join(repo, "notes.md"), "Notes.\n");
    git("add", ".");
    git("commit", "--quiet", "--message=Notes");
    git("switch", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", "--message=Merge notes", "docs");
    expect(() => tagRelease(repo)).toThrow(/did not change VERSION/u);
    expect(git("tag", "--list")).toBe("");
  });

  it("refuses a VERSION with spaces, which pnpm client:restart would not match", async () => {
    git("switch", "--quiet", "--create", "spaced");
    await writeFile(join(repo, "VERSION"), "1.1.1 \n");
    git("commit", "--quiet", "--all", "--message=Spaced");
    git("switch", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", "--message=Merge spaced", "spaced");
    expect(() => tagRelease(repo)).toThrow(/VERSION is 1\.1\.1 , not MAJOR\.MINOR\.PATCH/u);
    expect(git("tag", "--list")).toBe("");
  });

  it("refuses an uncommitted change, and tags nothing", async () => {
    await writeFile(join(repo, "VERSION"), "1.1.1\n");
    expect(() => tagRelease(repo)).toThrow(/uncommitted changes/u);
    expect(git("tag", "--list")).toBe("");
  });
});
