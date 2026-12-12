// The release check.yml cuts after a push to main passes: what the next version is, how the
// changelog moves under it, and what the GitHub release says.
import { describe, expect, it } from "bun:test";
import { versionProblems } from "./checks/changelog.ts";
import { cut, entries, nextVersion, notes, pending } from "./release.ts";

const RELEASED = `# Changelog

Intro.

## Unreleased

## 0.3.2

- Older. Upgrade step: none.
`;

const withEntries = (...lines: string[]) =>
  RELEASED.replace("## Unreleased\n", `## Unreleased\n\n${lines.join("\n")}\n`);

const PLAIN = "- Charts load faster.\n  Upgrade step: none.";
const STEP = "- Settings move to `access.yaml`. Upgrade step: move them.";
const BREAKING = "- Breaking: `query.run` takes `measures` only. Upgrade step: rename `metrics`.";

describe("pending", () => {
  it("is true only when Unreleased has entries", () => {
    expect(pending(RELEASED)).toBe(false);
    expect(pending(withEntries(PLAIN))).toBe(true);
  });
});

describe("entries", () => {
  it("splits a section into its bullets, keeping their wrapped lines", () => {
    expect(entries(`${PLAIN}\n\n${BREAKING}`)).toEqual([
      "Charts load faster.\n  Upgrade step: none.",
      BREAKING.slice(2),
    ]);
  });
});

describe("nextVersion", () => {
  it.each([
    ["0.3.2", [PLAIN], "0.3.3"],
    ["0.3.2", [PLAIN, STEP], "0.3.3"],
    ["0.3.2", [PLAIN, BREAKING], "0.4.0"],
    ["1.4.2", [PLAIN], "1.5.0"],
    ["1.4.2", [BREAKING], "2.0.0"],
  ])("moves %s with %j to %s", (version, lines, next) => {
    expect(nextVersion(version, entries(lines.join("\n")))).toBe(next);
  });

  it("refuses a version that isn't MAJOR.MINOR.PATCH", () => {
    expect(() => nextVersion("1.2", [])).toThrow(/MAJOR\.MINOR\.PATCH/u);
  });
});

describe("cut", () => {
  it("moves the entries under the version, below an empty Unreleased", () => {
    const changelog = cut(withEntries(PLAIN, "", BREAKING), "0.4.0");
    expect(changelog).toBe(
      RELEASED.replace("## Unreleased\n", `## Unreleased\n\n## 0.4.0\n\n${PLAIN}\n\n${BREAKING}\n`),
    );
    expect(versionProblems("0.4.0", changelog)).toEqual([]);
  });

  it("works on a changelog with no earlier version", () => {
    const changelog = cut(
      "# Changelog\n\n## Unreleased\n\n- First. Upgrade step: none.\n",
      "0.0.1",
    );
    expect(changelog).toBe(
      "# Changelog\n\n## Unreleased\n\n## 0.0.1\n\n- First. Upgrade step: none.\n",
    );
  });

  it("refuses an empty Unreleased", () => {
    expect(() => cut(RELEASED, "0.3.3")).toThrow(/nothing to release/u);
  });
});

describe("notes", () => {
  it("says a release with no upgrade steps needs only a restart", () => {
    const text = notes("0.3.3", PLAIN);
    expect(text).toMatch(/^\*\*Upgrade: restart only\.\*\*/u);
    expect(text).toContain("DIPPER_VERSION=0.3.3");
    expect(text).toContain(PLAIN);
  });

  it.each([
    ["a breaking entry", BREAKING],
    ["an upgrade step", STEP],
  ])("lists %s as a step the upgrade needs", (_name, entry) => {
    const text = notes("0.4.0", `${PLAIN}\n\n${entry}`);
    expect(text).toMatch(/^\*\*Upgrade: needs steps\.\*\*/u);
    // A step runs before the restart unless it says otherwise, then the pin moves.
    expect(text).toMatch(
      /before the restart, unless it says to do it after\. Then set `DIPPER_VERSION=0\.4\.0`/u,
    );
    const [steps = "", changes = ""] = text.split("## Changes");
    expect(steps).toContain(entry);
    expect(steps).not.toContain("Charts load faster");
    expect(changes).toContain(PLAIN);
  });
});
