// Terms and automatic instructions with their past revisions, under today's access.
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
const TERM = "terms/stockist.md";
const SKILL = "skills/weekly-sales/SKILL.md";

const resolveOpen: SubjectResolver = async (lookup) =>
  Promise.resolve(
    "id" in lookup && lookup.id === OPEN.id
      ? { ...OPEN, name: "sales", history: "current" }
      : undefined,
  );

const term = (text: string, title = "Stockist") =>
  `---\ntype: term\ntitle: ${title}\naliases: [reseller]\n---\n\n${text}\n`;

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
  type: "term" | "instruction",
  { id, history = true, as = NIA }: { id?: string; history?: boolean; as?: string } = {},
) {
  const reasons: string[] = [];
  const items = await contextFiles(fake.as(as, repoDir), type, {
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

it("gives a term's revisions newest first, the same ones a search without history cites", async () => {
  const tricky = "A shop.\n\n+++ b/terms/x.md\n-- a\n@@ -1 +1 @@\n\n  diff --git a/x b/x";
  const repoDir = await repoWith(
    { [TERM]: term("A store.") },
    { "terms/other.md": term("Other.", "Other") },
    { [TERM]: term(tricky).trimEnd() },
  );
  const { items, reasons } = await read(repoDir, "term", { id: "term:stockist" });
  const [latest, first] = await commitsOf(repoDir, TERM);
  expect(items).toMatchObject([
    { revision: latest, state: "published", text: tricky, author: "setup@acme.com" },
    { revision: first, state: "replaced", text: "A store.", title: "Stockist" },
  ]);
  expect(items[0]).toMatchObject({
    id: "term:stockist",
    name: "stockist",
    source: "Glossary",
    activation: "on_demand",
    aliases: ["reseller"],
    excerpt: "",
  });
  expect(items[0]?.at).toMatch(/Z$/u);
  expect(reasons).toEqual([]);
  const now = await read(repoDir, "term", { history: false });
  expect(now.items.map(({ id }) => id)).toEqual(["term:other", "term:stockist"]);
  expect(now.items.slice(1)).toEqual(items.slice(0, 1));
});

it("never shows what an earlier entry of the same name said", async () => {
  const repoDir = await repoWith(
    { [TERM]: term("Secret."), [SKILL]: skill("Secret.") },
    { [TERM]: undefined, [SKILL]: undefined },
    { [TERM]: term("New."), [SKILL]: skill("New.") },
  );
  expect((await read(repoDir, "term")).texts).toEqual(["New."]);
  expect((await read(repoDir, "instruction")).texts).toEqual(["New."]);
  await write(repoDir, TERM, undefined);
  expect((await read(repoDir, "term", { id: "term:stockist" })).items).toEqual([]);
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
  const nia = await read(repoDir, "instruction");
  expect(nia.texts).toEqual(["Now.", "One."]);
  expect(nia.reasons).toEqual([]);
  expect(nia.items[0]).toMatchObject({
    source: "Skill",
    activation: "automatic",
    description: "How to report sales.",
    subjects: [{ ...OPEN, name: "sales" }],
  });
  expect((await read(repoDir, "instruction", { as: ANA })).texts).toEqual([
    "Now.",
    "Marketing.",
    "One.",
  ]);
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
      expect(await read(repoDir, "instruction", { history })).toEqual({
        items: [],
        reasons: [],
        texts: [],
      });
    }
  }
});

it("follows a converted term into terms.yml, past commits that changed only other terms", async () => {
  const old = (stockist: string, vip = "Buys a lot.") =>
    `stockist: { title: Stockist, aliases: [reseller], description: ${stockist} }\nvip: { title: VIP, description: ${vip} }\n`;
  const repoDir = await repoWith(
    { "terms.yml": "stockist: { title: Gone, description: Secret. }\n" },
    { "terms.yml": "vip: { title: VIP, description: Buys a lot. }\n" },
    { "terms.yml": old("A store.") },
    { "terms.yml": old("A shop.") },
    { "terms.yml": old("A shop.", "Spends a lot.") },
    { "terms.yml": undefined, [TERM]: term("A shop.") },
  );
  const { items, reasons } = await read(repoDir, "term");
  const commits = await commitsOf(repoDir, "terms.yml");
  expect(items).toMatchObject([
    { revision: commits[0], text: "A shop.", state: "published" },
    { revision: commits[2], text: "A shop.", state: "replaced" },
    { revision: commits[3], text: "A store.", state: "replaced" },
  ]);
  expect(items).toHaveLength(3);
  expect(reasons).toEqual([]);
});

it("shows an instruction from before titles only as an old revision", async () => {
  const legacy = skill("One.").replace("type: instruction\ntitle: Weekly sales\n", "");
  const repoDir = await repoWith({ [SKILL]: legacy });
  const before = await read(repoDir, "instruction");
  expect(before.items).toEqual([]);
  expect(before.reasons.join(" ")).toContain("context.upgrade");
  await write(repoDir, SKILL, skill("One."));
  await commitAll(repoDir, "Convert");
  expect((await read(repoDir, "instruction")).items).toMatchObject([
    { text: "One.", state: "published" },
    { text: "One.", title: "Weekly sales", state: "replaced" },
  ]);
  await write(repoDir, SKILL, skill("Two."));
  await commitAll(repoDir, "Change");
  expect((await read(repoDir, "instruction")).items).toMatchObject([
    { text: "Two." },
    { text: "One." },
    { text: "One.", title: "Weekly sales" },
  ]);
});

it("names a revision by its text where no commit holds it, and says history is missing", async () => {
  const committed = await repoWith({ [TERM]: term("A store.") });
  await write(committed, TERM, term("Unsaved."));
  const plain = await clientRepo(false);
  await write(plain, TERM, term("Unsaved."));
  const found = await Promise.all([committed, plain].map(async (dir) => read(dir, "term")));
  for (const { items, texts, reasons } of found) {
    expect(texts).toEqual(["Unsaved."]);
    expect(items[0]?.revision).toMatch(/^content-[0-9a-f]{64}$/u);
    expect(items[0]?.author).toBeUndefined();
    expect(reasons).toEqual(["Some older versions of terms aren't available."]);
  }
  expect(found[0]?.items).toEqual(found[1]?.items ?? []);
  expect((await read(plain, "term", { history: false })).reasons).toEqual([]);
});

it("doesn't credit the commit where a shallow clone stops", async () => {
  const repoDir = await repoWith({ [TERM]: term("A store.") }, { "terms/x.md": term("X.", "X") });
  const clone = await clientRepo(false);
  const shallow = join(clone, "shallow");
  await git(clone, ["clone", "--quiet", "--depth=1", `file://${repoDir}`, shallow]);
  const { items, reasons } = await read(shallow, "term", { id: "term:stockist" });
  expect(items).toMatchObject([{ text: "A store.", state: "published" }]);
  expect(items[0]?.revision).toStartWith("content-");
  expect(reasons).toHaveLength(1);
});

it("leaves out invalid files, links and IDs that aren't names", async () => {
  const repoDir = await repoWith(
    { [TERM]: term("A store."), "terms/bad.md": "Nothing.\n" },
    { [TERM]: "Broken.\n" },
    { [TERM]: term("A shop.") },
  );
  const outside = join(await clientRepo(false), "out.md");
  await writeFile(outside, term("Outside."));
  await symlink(outside, join(repoDir, "terms/linked.md"));
  const { texts, reasons } = await read(repoDir, "term");
  expect(texts).toEqual(["A shop.", "A store."]);
  expect(reasons).toHaveLength(2);
  for (const id of [
    "term:../access",
    "term:",
    "stockist",
    "instruction:stockist",
    "term:-p",
    "term:stockist\n",
  ]) {
    expect((await read(repoDir, "term", { id })).items).toEqual([]);
  }
});

it("compares a merge to its first parent, whatever the repo's Git settings", async () => {
  const repoDir = await repoWith({ [TERM]: term("A store.\n\nIt resells.") });
  await git(repoDir, ["config", "diff.noprefix", "true"]);
  await git(repoDir, ["config", "diff.suppressBlankEmpty", "true"]);
  await git(repoDir, ["config", "diff.external", "false"]);
  await write(repoDir, ".gitattributes", "*.md -diff\n");
  await git(repoDir, ["checkout", "--quiet", "-b", "side"]);
  await write(repoDir, TERM, term("Draft."));
  await commitAll(repoDir, "Draft");
  await write(repoDir, TERM, term("A shop.\n\nIt resells."));
  await commitAll(repoDir, "Settle");
  await git(repoDir, ["checkout", "--quiet", "-"]);
  const who = ["-c", "user.name=Li", "-c", "user.email=li@acme.com"];
  await git(repoDir, [...who, "merge", "--quiet", "--no-ff", "-m", "Merge", "side"]);
  const { items } = await read(repoDir, "term");
  expect(items).toMatchObject([
    { text: "A shop.\n\nIt resells.", author: "li@acme.com" },
    { text: "A store.\n\nIt resells." },
  ]);
  expect(items).toHaveLength(2);
});

it("cites the revision that history lists first, and keeps it open after later commits", async () => {
  const repoDir = await repoWith({ [TERM]: term("A store."), [SKILL]: skill("One.") });
  await git(repoDir, ["config", "log.showRoot", "false"]);
  await git(repoDir, ["config", "core.abbrev", "7"]);
  const cited: string[] = [];
  const same = async () => {
    for (const type of ["term", "instruction"] as const) {
      const now = await read(repoDir, type, { history: false });
      const { items } = await read(repoDir, type);
      expect(now.items).toHaveLength(1);
      expect(now.items).toEqual(items.slice(0, 1));
    }
    const { items } = await read(repoDir, "term");
    const listed = items.map(({ revision }) => revision);
    cited.push(...listed.slice(0, 1));
    expect(cited.filter((revision) => !listed.includes(revision))).toEqual([]);
  };
  await same();
  // Reformatted: other bytes that say the same.
  await write(repoDir, TERM, term("A store.").replace("title: Stockist", 'title: "Stockist"'));
  await commitAll(repoDir, "Format");
  await same();
  expect(new Set(cited).size).toBe(2);
  // Only its mode changed, which is no revision.
  await chmod(join(repoDir, TERM), 0o755);
  await commitAll(repoDir, "Mode");
  await same();
  expect(new Set(cited).size).toBe(2);
  await write(repoDir, TERM, undefined);
  await commitAll(repoDir, "Remove");
  await write(repoDir, TERM, term("Back."));
  const [unsaved] = (await read(repoDir, "term", { history: false })).items;
  expect(unsaved?.revision).toStartWith("content-");
  expect((await read(repoDir, "term")).items).toEqual(unsaved === undefined ? [] : [unsaved]);
});

it("opens no past text unless asked for history", async () => {
  const repoDir = await repoWith({ [TERM]: term("Old.") }, { [TERM]: term("Now.") });
  const old = (await git(repoDir, ["rev-parse", `HEAD~1:${TERM}`])).trim();
  // Git fails if it needs this version, which history does.
  await rm(join(repoDir, ".git/objects", old.slice(0, 2), old.slice(2)), { force: true });
  const { items } = await read(repoDir, "term", { history: false });
  expect(items).toMatchObject([{ text: "Now.", revision: (await commitsOf(repoDir, TERM))[0] }]);
  const { items: all, reasons } = await read(repoDir, "term");
  expect(all).toEqual(items);
  expect(reasons).toHaveLength(1);
});
