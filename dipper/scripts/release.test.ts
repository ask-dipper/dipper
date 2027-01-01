// What dipper.yml publishes for each trigger, and how only a stable release moves the changelog.
import { describe, expect, it } from "bun:test";
import { versionProblems } from "./checks/changelog.ts";
import { entries } from "./checks/changes.ts";
import { channel, cut, nextVersion, nightlyNotes, notes } from "./release.ts";

const RELEASED = `# Changelog

Intro.

## 0.3.2

- Older. Upgrade step: none.
`;

const PLAIN = "- Charts load faster.\n  Upgrade step: none.";
const STEP = "- Settings move to `access.yaml`. Upgrade step: move them.";
const BREAKING = "- Breaking: `query.run` takes `measures` only. Upgrade step: rename `metrics`.";

describe("release channels", () => {
  it("moves nightly on every passing push, even with entries waiting for stable", () => {
    expect(channel("", "push")).toBe("nightly");
    expect(channel(BREAKING, "push")).toBe("nightly");
  });

  it.each(["schedule", "workflow_dispatch"])("cuts stable on %s only with entries", (event) => {
    expect(channel("", event)).toBe("none");
    expect(channel(PLAIN, event)).toBe("stable");
  });
});

describe("nightly notes", () => {
  it("still describes a nightly with no pending entries", () => {
    const text = nightlyNotes("", "abcd1234".repeat(5));
    expect(text).toContain("No unreleased entries");
    expect(text).toContain("Upgrade: restart only");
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
  it("puts the entries under the version, above the earlier ones", () => {
    const section = `${BREAKING}\n${PLAIN}`;
    const changelog = cut(RELEASED, "0.4.0", section);
    expect(changelog).toBe(RELEASED.replace("## 0.3.2", `## 0.4.0\n\n${section}\n\n## 0.3.2`));
    expect(versionProblems("0.4.0", changelog)).toEqual([]);
  });

  it("works on a changelog with no earlier version", () => {
    expect(cut("# Changelog\n\n", "0.0.1", "- First. Upgrade step: none.")).toBe(
      "# Changelog\n\n## 0.0.1\n\n- First. Upgrade step: none.\n",
    );
  });

  it("refuses to release nothing", () => {
    expect(() => cut(RELEASED, "0.3.3", "")).toThrow(/nothing to release/u);
  });
});

describe("notes", () => {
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
