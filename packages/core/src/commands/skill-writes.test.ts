// skill.preview, skill.publish, and skill.remove over made-up client repos.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, failed, logOf } from "./client-repo.ts";
import { BUILT_IN_NAMES } from "../skills/built-in.ts";

const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const as = (email: string, repoDir: string) => contextIn(repoDir, email, cube);

const REVIEW = `---
name: weekly-review
description: Review last week against the week before.
---
1. Query net revenue by week.
`;

const MARGINS = `---
name: margin-check
description: Check margins by product.
access: { groups: [marketing] }
---
1. Query contribution margin by product.
`;

/** Puts a skill file in the repo by hand, as the repo agent would. */
async function addSkill(repoDir: string, folder: string, text: string): Promise<void> {
  await mkdir(join(repoDir, "skills", folder), { recursive: true });
  await writeFile(join(repoDir, "skills", folder, "SKILL.md"), text);
}

const skillText = async (repoDir: string, folder: string) =>
  readFile(join(repoDir, "skills", folder, "SKILL.md"), "utf8");

describe("who writes skills", () => {
  it("refuses a viewer every write, and lets an admin with the viewer role preview", async () => {
    const repoDir = await clientRepo(false);
    await addSkill(repoDir, "weekly-review", REVIEW);
    const writes = [
      ["skill.preview", { skill: "weekly-review", text: REVIEW }],
      ["skill.publish", { skill: "weekly-review", text: REVIEW }],
      ["skill.remove", { skill: "weekly-review" }],
    ] as const;
    for (const [name, input] of writes) {
      await expect(runCommand(name, input, as("sam@acme.com", repoDir))).resolves.toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    await expect(
      runCommand("skill.preview", writes[0][1], as("nia@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("skill.preview", () => {
  it("checks a new skill without saving it", async () => {
    const repoDir = await clientRepo(false);
    const previewed = await runCommand(
      "skill.preview",
      { skill: "weekly-review", text: REVIEW },
      as("omar@acme.com", repoDir),
    );
    expect(previewed).toEqual({
      ok: true,
      result: { file: "skills/weekly-review/SKILL.md", text: REVIEW, replaces: null, warnings: [] },
    });
    await expect(readdir(repoDir)).resolves.not.toContain("skills");
  });

  it("shows the file it would replace, and warns about values that go stale", async () => {
    const repoDir = await clientRepo(false);
    await addSkill(repoDir, "weekly-review", REVIEW);
    const text = REVIEW.replace("by week.", "by week. Flag a drop past 8%.");
    const previewed = await runCommand(
      "skill.preview",
      { skill: "weekly-review", text },
      as("maya@acme.com", repoDir),
    );
    expect(previewed).toMatchObject({
      ok: true,
      result: { replaces: REVIEW, warnings: [expect.stringContaining("8%")] },
    });
  });

  it("refuses a skill with problems, and names them", async () => {
    const repoDir = await clientRepo(false);
    const draft = async (skill: string, text: string) =>
      runCommand("skill.preview", { skill, text }, as("omar@acme.com", repoDir));
    await expect(draft("weekly-review", MARGINS)).resolves.toEqual(
      failed(
        "invalid_input",
        "The skill's name, margin-check, doesn't match its folder, weekly-review.",
      ),
    );
    await expect(
      draft("margin-check", MARGINS.replace("[marketing]", "[wholesale]")),
    ).resolves.toEqual(
      failed(
        "invalid_input",
        "The skill's access names groups access.yaml doesn't declare: wholesale.",
      ),
    );
  });
});

describe("skill.publish", () => {
  it("writes the skill and commits it as the person, and skill.get reads it back", async () => {
    const repoDir = await clientRepo(true);
    const published = await runCommand(
      "skill.publish",
      { skill: "weekly-review", text: REVIEW.trimEnd() },
      as("omar@acme.com", repoDir),
    );
    expect(published).toEqual({
      ok: true,
      result: { file: "skills/weekly-review/SKILL.md", warnings: [] },
    });
    await expect(skillText(repoDir, "weekly-review")).resolves.toBe(REVIEW);
    await expect(logOf(repoDir)).resolves.toEqual([
      "omar@acme.com: Add skill weekly-review",
      "setup@acme.com: Start",
    ]);
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
    await expect(
      runCommand("skill.get", { name: "weekly-review" }, as("sam@acme.com", repoDir)),
    ).resolves.toMatchObject({
      ok: true,
      result: { instructions: "1. Query net revenue by week." },
    });
  });

  it("changes a skill whose access leaves the author out", async () => {
    const repoDir = await clientRepo(true);
    await runCommand(
      "skill.publish",
      { skill: "margin-check", text: MARGINS },
      as("omar@acme.com", repoDir),
    );
    const text = MARGINS.replace("by product.", "by product and channel.");
    const changed = await runCommand(
      "skill.publish",
      { skill: "margin-check", text },
      as("nia@acme.com", repoDir),
    );
    expect(changed).toMatchObject({ ok: true });
    await expect(skillText(repoDir, "margin-check")).resolves.toBe(text);
    await expect(logOf(repoDir)).resolves.toEqual([
      "nia@acme.com: Change skill margin-check",
      "omar@acme.com: Add skill margin-check",
      "setup@acme.com: Start",
    ]);
  });

  it("refuses a new skill past the most a client has, built-in skills included", async () => {
    const repoDir = await clientRepo(false);
    for (let count = 1; count <= 50 - BUILT_IN_NAMES.length; count += 1) {
      const folder = `skill-${String(count)}`;
      await addSkill(repoDir, folder, REVIEW.replace("weekly-review", folder));
    }
    const publish = async (skill: string, text: string) =>
      runCommand("skill.publish", { skill, text }, as("omar@acme.com", repoDir));
    await expect(publish("weekly-review", REVIEW)).resolves.toEqual(
      failed(
        "invalid_input",
        "The client has 50 skills, built-in ones included, the most it can have, since every description goes into each conversation. Remove one or switch a built-in one off first.",
      ),
    );
    await expect(publish("skill-1", REVIEW.replace("weekly-review", "skill-1"))).resolves.toEqual(
      expect.objectContaining({ ok: true }),
    );
    // The client's own version of a built-in skill replaces it, so the count stays the same.
    const own = REVIEW.replace("weekly-review", "my-data");
    await expect(publish("my-data", own)).resolves.toEqual(expect.objectContaining({ ok: true }));
  });

  it("is for admins and developers", async () => {
    const repoDir = await clientRepo(false);
    await expect(
      runCommand(
        "skill.publish",
        { skill: "weekly-review", text: REVIEW },
        as("sam@acme.com", repoDir),
      ),
    ).resolves.toEqual(
      failed("forbidden", "skill.publish needs the developer role or higher, an admin."),
    );
    // nia is an admin with the viewer role.
    await expect(
      runCommand(
        "skill.publish",
        { skill: "weekly-review", text: REVIEW },
        as("nia@acme.com", repoDir),
      ),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("a built-in skill", () => {
  const MY_DATA = REVIEW.replace("weekly-review", "my-data");

  it("checks the client's own version, beside the built-in one it would replace", async () => {
    const repoDir = await clientRepo(false);
    const previewed = await runCommand(
      "skill.preview",
      { skill: "my-data", text: MY_DATA },
      as("omar@acme.com", repoDir),
    );
    expect(previewed).toMatchObject({
      ok: true,
      result: { file: "skills/my-data/SKILL.md", text: MY_DATA },
    });
    expect(previewed).toHaveProperty(
      "result.replaces",
      expect.stringContaining("name: my-data\ndescription: Show the areas"),
    );
  });

  it("can't be removed, and says to switch it off instead", async () => {
    const repoDir = await clientRepo(false);
    await expect(
      runCommand("skill.remove", { skill: "my-data" }, as("omar@acme.com", repoDir)),
    ).resolves.toEqual(
      failed(
        "invalid_input",
        "my-data is built into Dipper, so it can't be removed. To stop offering it, add it to skills.off in dipper.config.yaml.",
      ),
    );
  });

  it("comes back when the client's own version is removed", async () => {
    const repoDir = await clientRepo(false);
    await addSkill(repoDir, "my-data", MY_DATA);
    await runCommand("skill.remove", { skill: "my-data" }, as("omar@acme.com", repoDir));
    const got = await runCommand("skill.get", { name: "my-data" }, as("omar@acme.com", repoDir));
    expect(got).toMatchObject({ ok: true, result: { kind: "built-in" } });
  });
});

describe("skill.remove", () => {
  it("removes the skill's folder and commits as the person", async () => {
    const repoDir = await clientRepo(true);
    await runCommand(
      "skill.publish",
      { skill: "margin-check", text: MARGINS },
      as("omar@acme.com", repoDir),
    );
    const removed = await runCommand(
      "skill.remove",
      { skill: "margin-check" },
      as("maya@acme.com", repoDir),
    );
    expect(removed).toEqual({ ok: true, result: { file: "skills/margin-check/SKILL.md" } });
    await expect(readdir(join(repoDir, "skills"))).resolves.toEqual([]);
    await expect(logOf(repoDir)).resolves.toEqual([
      "maya@acme.com: Remove skill margin-check",
      "omar@acme.com: Add skill margin-check",
      "setup@acme.com: Start",
    ]);
    await expect(git(repoDir, ["status", "--porcelain"])).resolves.toBe("");
  });

  it("says when there is no such skill", async () => {
    const repoDir = await clientRepo(false);
    await expect(
      runCommand("skill.remove", { skill: "weekly-review" }, as("omar@acme.com", repoDir)),
    ).resolves.toEqual(failed("not_found", "There is no skill named weekly-review."));
  });

  it("is for admins and developers", async () => {
    const repoDir = await clientRepo(false);
    await addSkill(repoDir, "weekly-review", REVIEW);
    await expect(
      runCommand("skill.remove", { skill: "weekly-review" }, as("ana@acme.com", repoDir)),
    ).resolves.toEqual(
      failed("forbidden", "skill.remove needs the developer role or higher, an admin."),
    );
    await expect(skillText(repoDir, "weekly-review")).resolves.toBe(REVIEW);
  });
});
