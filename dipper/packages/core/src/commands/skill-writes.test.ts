// Who publishes a shared skill, and what becomes of one that used to apply by itself
// (concept/skills.md#skills-that-applied-by-themselves).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { validateSkills } from "../skills/repo.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";

const fake = fakeCube();
const RULE = "Keep it to six cards.";
const skillText = (fields = ""): string =>
  `---\nname: six-cards\ndescription: How to lay out a page.\n${fields}---\n\n${RULE}\n`;
const AUTOMATIC = "type: instruction\ntitle: Six cards\nactivation: automatic\n";
const FOR_APP =
  "applies: { subjects: [{ kind: app, id: 018f6f2e-7c1a-7b3c-8d4e-5f6071829304 }], tasks: [edit] }\n";

let repoDir = "";
beforeEach(async () => {
  repoDir = await fixtureRepo();
});

async function run(email: string, name: string, input: object) {
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const context = await contextFor(
    { repoDir, cube: fake.cube, auth: { secret: "s".repeat(32) } },
    email,
    { name: "web", via: "session" },
    { stores },
  );
  return runCommand(name, input, context);
}

async function saved(text: string): Promise<readonly string[]> {
  await mkdir(join(repoDir, "skills/six-cards"), { recursive: true });
  await writeFile(join(repoDir, "skills/six-cards/SKILL.md"), text);
  const reports = await validateSkills(repoDir, ["finance"]);
  return reports.find(({ file }) => file === "skills/six-cards/SKILL.md")?.problems ?? [];
}

it("lets a developer publish a shared skill, and no editor", async () => {
  const input = { skill: "six-cards", text: skillText() };
  expect(await run("priya@acme.com", "skill.publish", input)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(await run("dev@acme.com", "skill.publish", input)).toMatchObject({ ok: true });
});

it("refuses to publish a skill that would apply by itself", async () => {
  const input = { skill: "six-cards", text: skillText(AUTOMATIC) };
  expect(await run("dev@acme.com", "skill.publish", input)).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: matching(/no longer apply/u) },
  });
});

it("names a leftover automatic skill and says where its text goes, whatever its format", async () => {
  for (const fields of [AUTOMATIC, "activation: automatic\n"]) {
    expect(await saved(skillText(fields))).toEqual([
      expect.stringContaining("the workspace's instructions setting"),
    ]);
  }
  const [forApp] = await saved(skillText(AUTOMATIC + FOR_APP));
  expect(forApp).toContain("the instructions of the app it was for");
  expect(forApp).not.toContain("Only some groups");
});

it("warns when only some groups could read a leftover", async () => {
  const [problem] = await saved(skillText(`${AUTOMATIC}access: { groups: [finance] }\n`));
  expect(problem).toContain("Only some groups could read this skill (finance)");
});

it("never offers a leftover, or gives out its steps", async () => {
  await saved(skillText(AUTOMATIC));
  const list = await run("dev@acme.com", "skill.list", {});
  expect(list).toMatchObject({ ok: true });
  expect(JSON.stringify(list)).not.toContain("six-cards");
  const got = await run("dev@acme.com", "skill.get", { name: "six-cards" });
  expect(got).toMatchObject({ ok: false, error: { code: "invalid_file" } });
  expect(JSON.stringify(got)).not.toContain(RULE);
});

it("still offers a skill people ask for", async () => {
  expect(await saved(skillText())).toEqual([]);
  expect(await run("dev@acme.com", "skill.get", { name: "six-cards" })).toMatchObject({
    ok: true,
    result: { instructions: RULE },
  });
});
