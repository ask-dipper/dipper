// The one-time move of a client repo's automatic skills to documents.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "bun:test";
import { resultOf } from "../calls/command.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { checkSkill } from "../skills/file.ts";
import { clientRepo, commitAll, logOf, undo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();
const DEVELOPER = "omar@acme.com";

const TERMS = `# Words Acme uses.
wholesale_account:
  title: Wholesale account
  aliases: [stockist, "B2B: account"]
  description: |
    A store that buys to resell.

    - Never a **shopper**.
# Asked about by finance.
vip:
  title: VIP
  description: A top buyer.
`;
const STEPS = `
1. Keep it to six cards.

---

## Then

Say so.
`;
const RULE = `---
# Agreed with Maya.
name: small-dashboards
description: Guidance for dashboards.
license: MIT
metadata: { team: growth }
activation: automatic
applies: { tasks: [edit] }
summary: Keep it to six cards.
---
${STEPS}`;
const EXPLICIT = "---\nname: recap\ndescription: Recaps a sale.\n---\n\n1. Recap it.\n";

async function oldRepo(files: Record<string, string> = {}) {
  const repoDir = await clientRepo(true);
  const all = {
    "terms.yml": TERMS,
    "skills/small-dashboards/SKILL.md": RULE,
    "skills/recap/SKILL.md": EXPLICIT,
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await commitAll(repoDir, "Old files");
  const context = fake.as(DEVELOPER, repoDir);
  const read = async (file: string) => readFile(join(repoDir, file), "utf8");
  const run = async (name: string, input: unknown = {}) => runCommand(name, input, context);
  return { repoDir, read, run, before: await logOf(repoDir) };
}

function revisionOf(result: unknown): string {
  if (typeof result === "object" && result !== null && "revision" in result) {
    return String(result.revision);
  }
  throw new Error("The preview has no revision.");
}

it("previews without writing, then converts everything in one commit that can be undone", async () => {
  const { repoDir, read, run, before } = await oldRepo();
  const preview = resultOf(await run("context.upgrade.preview"));
  expect(preview).toMatchObject({
    files: [
      {
        kind: "instruction",
        from: "skills/small-dashboards/SKILL.md",
        to: "skills/small-dashboards/SKILL.md",
        derivedTitle: true,
      },
    ],
    problems: [],
  });
  // The preview names files, never what they say.
  expect(JSON.stringify(preview)).not.toMatch(/stockist|top buyer|six cards/u);
  expect(await read("terms.yml")).toBe(TERMS);
  expect(existsSync(join(repoDir, "terms"))).toBe(false);

  const revision = revisionOf(preview);
  expect(resultOf(await run("context.upgrade", { revision }))).toMatchObject({ converted: 1 });
  expect(await read("terms.yml")).toBe(TERMS);
  const rule = await read("skills/small-dashboards/SKILL.md");
  // The steps people approved don't change by a character.
  expect(rule.endsWith(`---\n${STEPS}`)).toBe(true);
  for (const kept of ["# Agreed with Maya.", "license: MIT", "metadata: { team: growth }"]) {
    expect(rule).toContain(kept);
  }
  expect(checkSkill("small-dashboards", rule).skill).toMatchObject({
    title: "Small dashboards",
    summary: "Keep it to six cards.",
    applies: { tasks: ["edit"] },
  });
  expect(await read("skills/recap/SKILL.md")).toBe(EXPLICIT);
  expect(await logOf(repoDir)).toHaveLength(before.length + 1);
  expect((await git(repoDir, ["status", "--porcelain"])).trim()).toBe("");

  // Running it again finds nothing, whatever revision it is given.
  expect(resultOf(await run("context.upgrade", { revision }))).toMatchObject({ converted: 0 });
  expect(await logOf(repoDir)).toHaveLength(before.length + 1);

  await undo(repoDir);
  expect(await read("terms.yml")).toBe(TERMS);
  expect(await read("skills/small-dashboards/SKILL.md")).toBe(RULE);
});

it("refuses when a file changed since the preview", async () => {
  const { repoDir, read, run } = await oldRepo();
  const revision = revisionOf(resultOf(await run("context.upgrade.preview")));
  await writeFile(
    join(repoDir, "skills/small-dashboards/SKILL.md"),
    RULE.replace("six cards", "eight cards"),
  );
  expect(await run("context.upgrade", { revision })).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await read("skills/small-dashboards/SKILL.md")).toContain("eight cards");
  expect(existsSync(join(repoDir, "terms"))).toBe(false);
});

it("changes nothing when one record can't convert, and says which", async () => {
  const long = "x".repeat(300);
  const { repoDir, read, run } = await oldRepo({
    "terms.yml": `${TERMS}odd: { title: ${long}, description: Odd. }\n`,
    "terms/vip.md": "---\ntype: term\ntitle: Another VIP\n---\n\nSomeone else.\n",
    "skills/small-dashboards/SKILL.md": RULE.replace("license: MIT", "owner: maya"),
  });
  const preview = resultOf(await run("context.upgrade.preview"));
  expect(preview).toMatchObject({
    problems: [{ file: "skills/small-dashboards/SKILL.md" }],
  });
  expect(JSON.stringify(preview)).not.toContain(long);
  expect(await run("context.upgrade", { revision: revisionOf(preview) })).toMatchObject({
    ok: false,
    error: { code: "invalid_file" },
  });
  expect(await read("skills/small-dashboards/SKILL.md")).toContain("owner: maya");
  expect(existsSync(join(repoDir, "terms.yml"))).toBe(true);
});

it("ignores even a damaged terms.yml because only the database update reads it", async () => {
  const { run } = await oldRepo({ "terms.yml": "secret_word: [\n" });
  const preview = resultOf(await run("context.upgrade.preview"));
  expect(preview).toMatchObject({ problems: [] });
  expect(JSON.stringify(preview)).not.toContain("secret_word");
});

it("keeps the title a person gave an instruction, and one place to change it", async () => {
  const { read, run } = await oldRepo({
    "skills/small-dashboards/SKILL.md": RULE.replace(
      "license: MIT",
      "dipperTitle: Six cards at most\ndipperEnabled: false",
    ),
  });
  const revision = revisionOf(resultOf(await run("context.upgrade.preview")));
  await run("context.upgrade", { revision });
  const rule = await read("skills/small-dashboards/SKILL.md");
  expect(rule).toContain("title: Six cards at most");
  expect(rule).not.toContain("dipperTitle");
  expect(checkSkill("small-dashboards", rule).skill?.disabled).toBe(true);
});

it("is for developers, and finds nothing to do in a new workspace", async () => {
  const repoDir = await clientRepo(true);
  expect(
    await runCommand("context.upgrade.preview", {}, fake.as("li@acme.com", repoDir)),
  ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(
    resultOf(await runCommand("context.upgrade.preview", {}, fake.as(DEVELOPER, repoDir))),
  ).toMatchObject({ files: [], problems: [] });
});
