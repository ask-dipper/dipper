// Automatic instructions with their past revisions, under today's access.
import { chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { ContextDocument } from "../chat/context-documents.ts";
import { git } from "../repo/git.ts";
import type { SubjectRef } from "../repo/subject.ts";
import { clientRepo, commitAll } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { contextFiles } from "./context-files.ts";
import type { SubjectResolver } from "./subjects.ts";

const fake = salesCube();
const NIA = "nia@acme.com";
const ANA = "ana@acme.com"; // In marketing. Nia isn't.
const OPEN: SubjectRef = { kind: "app", id: "11111111-1111-4111-8111-111111111111" };
const SHUT: SubjectRef = { kind: "app", id: "22222222-2222-4222-8222-222222222222" };
const SKILL = "skills/weekly-sales/SKILL.md";

const resolveOpen: SubjectResolver = async (lookup) =>
  Promise.resolve(
    "id" in lookup && lookup.id === OPEN.id
      ? { ...OPEN, name: "sales", history: "current" }
      : undefined,
  );

function skill(text: string, { extra = "", activation = "automatic" } = {}) {
  const document = activation === "automatic" ? "type: instruction\ntitle: Weekly sales\n" : "";
  return `---\n${document}name: weekly-sales\ndescription: How to report sales.\nactivation: ${activation}\n${extra}---\n\n${text}\n`;
}
const groups = (name: string) => ({ extra: `access: { groups: [${name}] }\n` });
const about = (...refs: SubjectRef[]) => ({
  extra: `applies: { subjects: [${refs.map(({ kind, id }) => `{ kind: ${kind}, id: ${id} }`).join(", ")}] }\n`,
});

async function write(repoDir: string, file: string, text: string | undefined) {
  const path = join(repoDir, file);
  await mkdir(dirname(path), { recursive: true });
  await (text === undefined ? rm(path) : writeFile(path, text));
}

/** A repo with one commit for each set of files, oldest first. */
async function repoWith(
  ...commits: readonly Readonly<Record<string, string | undefined>>[]
): Promise<string> {
  const repoDir = await clientRepo(true);
  for (const [at, files] of commits.entries()) {
    for (const [file, text] of Object.entries(files)) {
      await write(repoDir, file, text);
    }
    await commitAll(repoDir, `Commit ${String(at)}`);
  }
  return repoDir;
}

async function read(
  repoDir: string,
  { id, history = true, as = NIA }: { id?: string; history?: boolean; as?: string } = {},
) {
  const reasons: string[] = [];
  const items = await contextFiles(fake.as(as, repoDir), {
    history,
    resolve: resolveOpen,
    unavailable: (reason) => reasons.push(reason),
    ...(id === undefined ? {} : { id }),
  });
  for (const item of items) {
    expect(Value.Check(ContextDocument, item)).toBe(true);
  }
  return { items, reasons, texts: items.map(({ text }) => text) };
}

const commitsOf = async (repoDir: string, file: string) =>
  (await git(repoDir, ["log", "--format=%H", "--", file])).trim().split("\n");

it("gives an instruction's revisions newest first, the same ones a search without history cites", async () => {
  const tricky = "A shop.\n\n+++ b/skills/x.md\n-- a\n@@ -1 +1 @@\n\n  diff --git a/x b/x";
  const repoDir = await repoWith(
    { [SKILL]: skill("A store.") },
    { "README.md": "Something else." },
    { [SKILL]: skill(tricky).trimEnd() },
  );
  const { items, reasons } = await read(repoDir, { id: "instruction:weekly-sales" });
  const [latest, first] = await commitsOf(repoDir, SKILL);
  expect(items).toMatchObject([
    { revision: latest, state: "published", text: tricky, author: "setup@acme.com" },
    { revision: first, state: "replaced", text: "A store.", title: "Weekly sales" },
  ]);
  expect(items[0]).toMatchObject({
    id: "instruction:weekly-sales",
    name: "weekly-sales",
    source: "Skill",
    activation: "automatic",
    aliases: [],
    excerpt: "",
  });
  expect(items[0]?.at).toMatch(/Z$/u);
  expect(reasons).toEqual([]);
  const now = await read(repoDir, { history: false });
  expect(now.items.map(({ id }) => id)).toEqual(["instruction:weekly-sales"]);
  expect(now.items).toEqual(items.slice(0, 1));
});

it("never shows what an earlier entry of the same name said", async () => {
  const repoDir = await repoWith(
    { [SKILL]: skill("Secret.") },
    { [SKILL]: undefined },
    { [SKILL]: skill("New.") },
  );
  expect((await read(repoDir)).texts).toEqual(["New."]);
  await write(repoDir, SKILL, undefined);
  expect((await read(repoDir, { id: "instruction:weekly-sales" })).items).toEqual([]);
});

it("holds each revision of an instruction to its own groups and subjects, saying nothing", async () => {
  const repoDir = await repoWith(
    { [SKILL]: skill("One.") },
    { [SKILL]: skill("Marketing.", groups("marketing")) },
    { [SKILL]: skill("Shut.", about(OPEN, SHUT)) },
    { [SKILL]: skill("By hand.", { activation: "explicit" }) },
    { [SKILL]: skill("Off.", { extra: "dipperEnabled: false\n" }) },
    { [SKILL]: skill("Now.", about(OPEN)) },
  );
  const nia = await read(repoDir);
  expect(nia.texts).toEqual(["Now.", "One."]);
  expect(nia.reasons).toEqual([]);
  expect(nia.items[0]).toMatchObject({
    source: "Skill",
    activation: "automatic",
    description: "How to report sales.",
    subjects: [{ ...OPEN, name: "sales" }],
  });
  expect((await read(repoDir, { as: ANA })).texts).toEqual(["Now.", "Marketing.", "One."]);
});

it("gives no history of an instruction the viewer can't use today", async () => {
  for (const now of [
    skill("Now.", groups("marketing")),
    skill("Now.", about(OPEN, SHUT)),
    skill("Now.", { extra: "dipperEnabled: false\n" }),
    skill("Now.", { activation: "explicit" }),
  ]) {
    const repoDir = await repoWith({ [SKILL]: skill("Open to all.") }, { [SKILL]: now });
    for (const history of [true, false]) {
      expect(await read(repoDir, { history })).toEqual({
        items: [],
        reasons: [],
        texts: [],
      });
    }
  }
});

it("shows an instruction from before titles only as an old revision", async () => {
  const legacy = skill("One.").replace("type: instruction\ntitle: Weekly sales\n", "");
  const repoDir = await repoWith({ [SKILL]: legacy });
  const before = await read(repoDir);
  expect(before.items).toEqual([]);
  expect(before.reasons.join(" ")).toContain("adds type: instruction and a title");
  await write(repoDir, SKILL, skill("One."));
  await commitAll(repoDir, "Convert");
  expect((await read(repoDir)).items).toMatchObject([
    { text: "One.", state: "published" },
    { text: "One.", title: "Weekly sales", state: "replaced" },
  ]);
  await write(repoDir, SKILL, skill("Two."));
  await commitAll(repoDir, "Change");
  expect((await read(repoDir)).items).toMatchObject([
    { text: "Two." },
    { text: "One." },
    { text: "One.", title: "Weekly sales" },
  ]);
});

it("names a revision by its text where no commit holds it, and says history is missing", async () => {
  const committed = await repoWith({ [SKILL]: skill("A store.") });
  await write(committed, SKILL, skill("Unsaved."));
  const plain = await clientRepo(false);
  await write(plain, SKILL, skill("Unsaved."));
  const found = await Promise.all([committed, plain].map(async (dir) => read(dir)));
  for (const { items, texts, reasons } of found) {
    expect(texts).toEqual(["Unsaved."]);
    expect(items[0]?.revision).toMatch(/^content-[0-9a-f]{64}$/u);
    expect(items[0]?.author).toBeUndefined();
    expect(reasons).toEqual(["Some older versions of instructions aren't available."]);
  }
  expect(found[0]?.items).toEqual(found[1]?.items ?? []);
  expect((await read(plain, { history: false })).reasons).toEqual([]);
});

it("doesn't credit the commit where a shallow clone stops", async () => {
  const repoDir = await repoWith({ [SKILL]: skill("A store.") }, { "README.md": "X." });
  const clone = await clientRepo(false);
  const shallow = join(clone, "shallow");
  await git(clone, ["clone", "--quiet", "--depth=1", `file://${repoDir}`, shallow]);
  const { items, reasons } = await read(shallow, { id: "instruction:weekly-sales" });
  expect(items).toMatchObject([{ text: "A store.", state: "published" }]);
  expect(items[0]?.revision).toStartWith("content-");
  expect(reasons).toHaveLength(1);
});

it("leaves out invalid files, links and IDs that aren't names", async () => {
  const repoDir = await repoWith(
    { [SKILL]: skill("A store."), "skills/bad/SKILL.md": "Nothing.\n" },
    { [SKILL]: "Broken.\n" },
    { [SKILL]: skill("A shop.") },
  );
  const outside = join(await clientRepo(false), "out.md");
  await writeFile(outside, skill("Outside."));
  await mkdir(join(repoDir, "skills/linked"));
  await symlink(outside, join(repoDir, "skills/linked/SKILL.md"));
  const { texts, reasons } = await read(repoDir);
  expect(texts).toEqual(["A shop.", "A store."]);
  expect(reasons).toHaveLength(2);
  for (const id of [
    "instruction:../access",
    "instruction:",
    "stockist",
    "instruction:stockist",
    "instruction:-p",
    "instruction:weekly-sales\n",
  ]) {
    expect((await read(repoDir, { id })).items).toEqual([]);
  }
});

it("compares a merge to its first parent, whatever the repo's Git settings", async () => {
  const repoDir = await repoWith({ [SKILL]: skill("A store.\n\nIt resells.") });
  await git(repoDir, ["config", "diff.noprefix", "true"]);
  await git(repoDir, ["config", "diff.suppressBlankEmpty", "true"]);
  await git(repoDir, ["config", "diff.external", "false"]);
  await write(repoDir, ".gitattributes", "*.md -diff\n");
  await git(repoDir, ["checkout", "--quiet", "-b", "side"]);
  await write(repoDir, SKILL, skill("Draft."));
  await commitAll(repoDir, "Draft");
  await write(repoDir, SKILL, skill("A shop.\n\nIt resells."));
  await commitAll(repoDir, "Settle");
  await git(repoDir, ["checkout", "--quiet", "-"]);
  const who = ["-c", "user.name=Li", "-c", "user.email=li@acme.com"];
  await git(repoDir, [...who, "merge", "--quiet", "--no-ff", "-m", "Merge", "side"]);
  const { items } = await read(repoDir);
  expect(items).toMatchObject([
    { text: "A shop.\n\nIt resells.", author: "li@acme.com" },
    { text: "A store.\n\nIt resells." },
  ]);
  expect(items).toHaveLength(2);
});

it("cites the revision that history lists first, and keeps it open after later commits", async () => {
  const repoDir = await repoWith({ [SKILL]: skill("A store.") });
  await git(repoDir, ["config", "log.showRoot", "false"]);
  await git(repoDir, ["config", "core.abbrev", "7"]);
  const cited: string[] = [];
  const same = async () => {
    const now = await read(repoDir, { history: false });
    const { items } = await read(repoDir);
    expect(now.items).toHaveLength(1);
    expect(now.items).toEqual(items.slice(0, 1));
    const listed = items.map(({ revision }) => revision);
    cited.push(...listed.slice(0, 1));
    expect(cited.filter((revision) => !listed.includes(revision))).toEqual([]);
  };
  await same();
  // Reformatted: other bytes that say the same.
  await write(
    repoDir,
    SKILL,
    skill("A store.").replace("title: Weekly sales", 'title: "Weekly sales"'),
  );
  await commitAll(repoDir, "Format");
  await same();
  expect(new Set(cited).size).toBe(2);
  // Only its mode changed, which is no revision.
  await chmod(join(repoDir, SKILL), 0o755);
  await commitAll(repoDir, "Mode");
  await same();
  expect(new Set(cited).size).toBe(2);
  await write(repoDir, SKILL, undefined);
  await commitAll(repoDir, "Remove");
  await write(repoDir, SKILL, skill("Back."));
  const [unsaved] = (await read(repoDir, { history: false })).items;
  expect(unsaved?.revision).toStartWith("content-");
  expect((await read(repoDir)).items).toEqual(unsaved === undefined ? [] : [unsaved]);
});

it("opens no past text unless asked for history", async () => {
  const repoDir = await repoWith({ [SKILL]: skill("Old.") }, { [SKILL]: skill("Now.") });
  const old = (await git(repoDir, ["rev-parse", `HEAD~1:${SKILL}`])).trim();
  // Git fails if it needs this version, which history does.
  await rm(join(repoDir, ".git/objects", old.slice(0, 2), old.slice(2)), { force: true });
  const { items } = await read(repoDir, { history: false });
  expect(items).toMatchObject([{ text: "Now.", revision: (await commitsOf(repoDir, SKILL))[0] }]);
  const { items: all, reasons } = await read(repoDir);
  expect(all).toEqual(items);
  expect(reasons).toHaveLength(1);
});
