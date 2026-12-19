import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { readSkillsFolder, validateSkills } from "./repo.ts";

const fixtureRepo = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));

describe("a skill folder that can't be read", () => {
  it("gets a problem of its own, and the other skills still load", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-skills-"));
    await mkdir(join(repoDir, "skills", "a", "SKILL.md"), { recursive: true });
    await mkdir(join(repoDir, "skills", "b"));
    await writeFile(
      join(repoDir, "skills", "b", "SKILL.md"),
      "---\nname: b\ndescription: Review last week against the week before.\n---\n1. Query net revenue by week.\n",
    );
    const { skills } = await readSkillsFolder(repoDir);
    expect(skills.map(({ folder, checked }) => [folder, checked.skill?.name])).toEqual([
      ["a", undefined],
      ["b", "b"],
    ]);
    const reports = await validateSkills(repoDir, []);
    expect(reports.map(({ file, problems }) => [file, problems.length])).toEqual([
      ["skills/a/SKILL.md", 1],
      ["skills/b/SKILL.md", 0],
    ]);
    expect(reports[0]?.problems[0]).toBe("Dipper couldn't read the a skill (EISDIR).");
  });
});

describe("Acme's skills", () => {
  it("pass validation with no warnings, and leave the built-in skills out", async () => {
    const groups = listGroups(await readAccessFile(fixtureRepo));
    const reports = await validateSkills(fixtureRepo, groups);
    expect(reports.map(({ file }) => file)).toEqual([
      "skills/promotion-recap/SKILL.md",
      "skills/returns-check/SKILL.md",
      "skills/weekly-review/SKILL.md",
    ]);
    expect(reports.every((report) => report.problems.length === 0)).toBe(true);
    expect(reports.every((report) => report.warnings === undefined)).toBe(true);
  });
});

describe("skills.off in dipper.config.yaml", () => {
  it("is a problem when it names a skill Dipper doesn't build in", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-skills-"));
    await writeFile(
      join(repoDir, "dipper.config.yaml"),
      "timezone: America/New_York\nskills: { off: [my-data, dipper-101, why-did-this-change, shopify-sales, weekly-review] }\n",
    );
    const folders = await readdir(new URL("built-in/", import.meta.url), { withFileTypes: true });
    const names = folders
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
    expect(await validateSkills(repoDir, [])).toEqual([
      {
        file: "dipper.config.yaml",
        problems: [
          `skills.off names skills Dipper doesn't build in: weekly-review. The built-in skills are ${names.join(", ")}.`,
        ],
      },
    ]);
  });
});
