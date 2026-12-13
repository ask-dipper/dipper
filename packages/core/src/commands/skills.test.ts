import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { BUILT_IN_NAMES } from "../skills/built-in.ts";
import { clientRepo, contextIn, failed } from "./client-repo.ts";

const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const REVIEW = `---
name: weekly-review
description: Review last week against the week before.
---
1. Query net revenue by week.
`;

const MARGINS = `---
name: margin-check
description: Check margins by product.
access: { groups: [finance] }
---
1. Query contribution margin by product.
`;

/** A client repo with these skill files, by folder, and every built-in skill switched off. */
async function repoWithSkills(
  files: Record<string, string>,
  off = BUILT_IN_NAMES,
): Promise<string> {
  const repoDir = await clientRepo(false);
  const config = `timezone: America/New_York\nskills: { off: [${off.join(", ")}] }\n`;
  await writeFile(join(repoDir, "dipper.config.yaml"), config);
  for (const [folder, text] of Object.entries(files)) {
    await mkdir(join(repoDir, "skills", folder), { recursive: true });
    await writeFile(join(repoDir, "skills", folder, "SKILL.md"), text);
  }
  return repoDir;
}

describe("skill.list", () => {
  it("still checks a scope named in an older skill's access", async () => {
    const repoDir = await repoWithSkills({ "margin-check": MARGINS.replace("[finance]", "[pii]") });
    const li = contextIn(repoDir, "li@acme.com", cube);
    expect(await runCommand("skill.list", {}, li)).toMatchObject({ ok: true, result: [] });
    const scoped = { ...li, person: { ...li.person, scopes: ["pii"] } };
    expect(await runCommand("skill.list", {}, scoped)).toMatchObject({
      ok: true,
      result: [{ name: "margin-check" }],
    });
  });

  it("lists each skill the person can run, by name, with its description", async () => {
    const repoDir = await repoWithSkills({ "weekly-review": REVIEW, "margin-check": MARGINS });
    const listed = await runCommand("skill.list", {}, contextIn(repoDir, "li@acme.com", cube));
    expect(listed).toEqual({
      ok: true,
      result: [
        { name: "margin-check", kind: "client", description: "Check margins by product." },
        {
          name: "weekly-review",
          kind: "client",
          description: "Review last week against the week before.",
        },
      ],
    });
  });

  it("gives the inputs a skill asks for before it runs, each required unless it says not", async () => {
    const asking = `---
name: why-did-this-change
description: Look into why a metric moved.
inputs:
  - name: change
    prompt: What changed that you would like to understand?
  - name: period
    prompt: Over what period?
    required: false
---
1. Find the metric.
`;
    const repoDir = await repoWithSkills({ "why-did-this-change": asking });
    const listed = await runCommand("skill.list", {}, contextIn(repoDir, "li@acme.com", cube));
    expect(listed).toEqual({
      ok: true,
      result: [
        {
          name: "why-did-this-change",
          kind: "client",
          description: "Look into why a metric moved.",
          inputs: [
            {
              name: "change",
              prompt: "What changed that you would like to understand?",
              required: true,
            },
            { name: "period", prompt: "Over what period?", required: false },
          ],
        },
      ],
    });
  });

  it("skips a broken skill instead of failing, since dipper validate reports it", async () => {
    const repoDir = await repoWithSkills({ "weekly-review": REVIEW, broken: "No front matter." });
    const listed = await runCommand("skill.list", {}, contextIn(repoDir, "li@acme.com", cube));
    expect(listed).toEqual({
      ok: true,
      result: [
        {
          name: "weekly-review",
          kind: "client",
          description: "Review last week against the week before.",
        },
      ],
    });
  });

  it("says which skills build something, in the list and with the steps", async () => {
    const off = BUILT_IN_NAMES.filter((name) => name !== "build-a-cube" && name !== "my-data");
    const context = contextIn(await repoWithSkills({}, off), "omar@acme.com", cube);
    const listed = await runCommand("skill.list", {}, context);
    expect(listed).toMatchObject({
      ok: true,
      result: [{ name: "build-a-cube", builds: true }, { name: "my-data" }],
    });
    expect(listed).not.toMatchObject({ result: [{}, { builds: true }] });
    const got = await runCommand("skill.get", { name: "build-a-cube" }, context);
    expect(got).toMatchObject({ ok: true, result: { name: "build-a-cube", builds: true } });
  });

  it("lists nothing when the repo has no skills folder and every built-in skill is off", async () => {
    const repoDir = await repoWithSkills({});
    const listed = await runCommand("skill.list", {}, contextIn(repoDir, "sam@acme.com", cube));
    expect(listed).toEqual({ ok: true, result: [] });
  });
});

describe("skill.get", () => {
  it("gives the skill's file and steps", async () => {
    const repoDir = await repoWithSkills({ "weekly-review": REVIEW });
    const got = await runCommand(
      "skill.get",
      { name: "weekly-review" },
      contextIn(repoDir, "sam@acme.com", cube),
    );
    expect(got).toEqual({
      ok: true,
      result: {
        name: "weekly-review",
        kind: "client",
        description: "Review last week against the week before.",
        file: "skills/weekly-review/SKILL.md",
        instructions: "1. Query net revenue by week.",
      },
    });
  });

  it("returns required and optional inputs alongside the steps", async () => {
    const asking = REVIEW.replace(
      "\n---\n1.",
      [
        "",
        "inputs:",
        "  - { name: change, prompt: What changed? }",
        "  - { name: period, prompt: Over what period?, required: false }",
        "---",
        "1.",
      ].join("\n"),
    );
    const repoDir = await repoWithSkills({ "weekly-review": asking });
    const got = await runCommand(
      "skill.get",
      { name: "weekly-review" },
      contextIn(repoDir, "sam@acme.com", cube),
    );
    expect(got).toMatchObject({
      ok: true,
      result: {
        inputs: [
          { name: "change", prompt: "What changed?", required: true },
          { name: "period", prompt: "Over what period?", required: false },
        ],
        instructions: "1. Query net revenue by week.",
      },
    });
  });

  it("answers a skill the person can't run as one that doesn't exist", async () => {
    const repoDir = await repoWithSkills({ "margin-check": MARGINS });
    const hidden = await runCommand(
      "skill.get",
      { name: "margin-check" },
      contextIn(repoDir, "ana@acme.com", cube),
    );
    const missing = await runCommand(
      "skill.get",
      { name: "nothing-here" },
      contextIn(repoDir, "ana@acme.com", cube),
    );
    expect(hidden).toEqual(failed("not_found", "There is no skill named margin-check."));
    expect(missing).toEqual(failed("not_found", "There is no skill named nothing-here."));
  });

  it("says a broken skill has problems", async () => {
    const repoDir = await repoWithSkills({ broken: "No front matter." });
    const got = await runCommand(
      "skill.get",
      { name: "broken" },
      contextIn(repoDir, "omar@acme.com", cube),
    );
    expect(got).toEqual(
      failed(
        "invalid_file",
        "skills/broken/SKILL.md has problems: The skill needs front matter between --- lines, with a name and a description. Run dipper validate.",
      ),
    );
  });

  it("answers a broken skill as missing unless the person is an admin or a developer", async () => {
    const secret = "---\nname: margin-check\ndescription: Finance: only\n---\nSteps.\n";
    const repoDir = await repoWithSkills({ "margin-check": secret });
    const get = async (email: string) =>
      runCommand("skill.get", { name: "margin-check" }, contextIn(repoDir, email, cube));
    const missing = failed("not_found", "There is no skill named margin-check.");
    expect(await get("ana@acme.com")).toEqual(missing);
    expect(await get("li@acme.com")).toEqual(missing);
    expect(await get("nia@acme.com")).toMatchObject({ error: { code: "invalid_file" } });
    expect(await get("omar@acme.com")).toMatchObject({ error: { code: "invalid_file" } });
  });

  it("refuses a name that could reach outside the skills folder", async () => {
    const repoDir = await repoWithSkills({ "weekly-review": REVIEW });
    const got = await runCommand(
      "skill.get",
      { name: "../apps" },
      contextIn(repoDir, "li@acme.com", cube),
    );
    expect(got).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
