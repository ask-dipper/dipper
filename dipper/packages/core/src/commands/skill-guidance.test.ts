import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { guidanceFor } from "./skill-guidance.ts";
import { ResolvedSubject } from "./subjects.ts";

const AUTH = { secret: "s".repeat(32) };
const fake = fakeCube();

async function setup() {
  const repoDir = await fixtureRepo();
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const as = async (email: string) =>
    contextFor(
      { repoDir, cube: fake.cube, auth: AUTH },
      email,
      { name: "cli", via: "process", scope: "write" },
      { stores },
    );
  const maya = await as("maya@acme.com");
  await runCommand("subject.initialize", {}, maya);
  const found = await runCommand("subject.resolve", { kind: "app", name: "weekly-sales" }, maya);
  const { id } = Value.Parse(ResolvedSubject, found.ok ? found.result : undefined);
  const save = async (name: string, says: string, subject?: string): Promise<void> => {
    const scope = subject === undefined ? "" : `  subjects:\n    - { kind: app, id: ${subject} }\n`;
    await mkdir(join(repoDir, "skills", name), { recursive: true });
    await writeFile(
      join(repoDir, "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Guidance.\ntype: instruction\ntitle: ${name}\nactivation: automatic\napplies:\n${scope}  tasks: [edit]\nsummary: ${says}\n---\n\n${says}\n`,
    );
  };
  return { repoDir, maya, id, save };
}

it("finds guidance for the app being changed, and none for another", async () => {
  const { maya, id, save } = await setup();
  await save("small", "Keep it to six cards.", id);
  const found = await guidanceFor(maya, "weekly-sales", false);
  expect(found?.text).toContain("Keep it to six cards.");
  expect(found?.stop).toBe(false);
  expect(await guidanceFor(maya, "margins", false)).toBeUndefined();
  expect(await guidanceFor(maya, undefined, false)).toBeUndefined();
});

it("has the person settle guidance that may disagree, and stops where nobody can", async () => {
  const { maya, id, save } = await setup();
  await save("small", "Keep it to six cards.", id);
  await save("full", "Show every table.");
  const asked = await guidanceFor(maya, "weekly-sales", false);
  expect(asked?.text).toContain("ask the person which to follow");
  expect(asked?.text).toContain("Keep it to six cards.");
  expect(asked?.text).toContain("Show every table.");
  expect(asked?.stop).toBe(false);
  expect(await guidanceFor(maya, "weekly-sales", true)).toMatchObject({ stop: true });
});

it("waits when what covers the app is still in the old format, and only then", async () => {
  const { repoDir, maya, id, save } = await setup();
  await save("small", "Keep it to six cards.", id);
  const file = join(repoDir, "skills/small/SKILL.md");
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace("type: instruction\ntitle: small\n", ""));
  const asked = await guidanceFor(maya, "weekly-sales", false);
  expect(asked?.text).toContain("adds type: instruction and a title");
  expect(asked?.text).not.toContain("six cards");
  expect(asked?.stop).toBe(false);
  expect(await guidanceFor(maya, "weekly-sales", true)).toMatchObject({ stop: true });
  expect(await guidanceFor(maya, "margins", false)).toBeUndefined();
});
