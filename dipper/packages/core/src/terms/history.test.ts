// The terms a workspace kept before notes held them, with their past versions.
import { appendFile, mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "bun:test";
import { CommandError } from "../errors.ts";
import { git } from "../repo/git.ts";
import { clientRepo, commitAll } from "../test/client-repo.ts";
import { legacyTerms } from "./history.ts";

type Files = Readonly<Record<string, string | undefined>>;

const FILE = "terms/stockist.md";
const OLD = "terms.yml";

const term = (text: string, extra = "") =>
  `---\ntype: term\ntitle: Stockist\naliases: [reseller]\n${extra}---\n\n${text}\n`;
const entry = (id: string, text: string) =>
  `${id}: { title: Stockist, aliases: [reseller], description: ${text} }\n`;

async function write(repoDir: string, files: Files): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    const path = join(repoDir, file);
    await mkdir(dirname(path), { recursive: true });
    await (text === undefined ? rm(path) : writeFile(path, text));
  }
}

/** A repo with one commit for each set of files, oldest first. */
async function repoWith(...commits: readonly Files[]): Promise<string> {
  const repoDir = await clientRepo(true);
  for (const [at, files] of commits.entries()) {
    await write(repoDir, files);
    await commitAll(repoDir, `Commit ${String(at)}`);
  }
  return repoDir;
}

/** What each version of each term says, oldest first, and whether a commit holds it. */
async function said(repoDir: string) {
  const terms = await legacyTerms(repoDir);
  return Object.fromEntries(
    terms.map(({ id, versions }) => [
      id,
      versions.map(({ term: { description }, at }) =>
        at === undefined ? `${description} (unsaved)` : description,
      ),
    ]),
  );
}

const refusal = async (repoDir: string): Promise<string> =>
  legacyTerms(repoDir).then(
    () => "",
    (error: unknown) => (error instanceof CommandError ? `${error.code}: ${error.message}` : ""),
  );

it("gives each version oldest first, with every field, who wrote it and when", async () => {
  const extra = "topics: [sales]\nactivation: always\naudience: { groups: [finance] }\n";
  const repoDir = await repoWith(
    { [FILE]: term("A store.") },
    { [FILE]: term("A shop.", extra) },
    // Only the comment changed, so the version stays the one before.
    { [FILE]: term("A shop.", `# Ask Li.\n${extra}`) },
  );
  const printed = await git(repoDir, ["log", "--reverse", "--format=%aI %ae", "--", FILE]);
  const [first, second] = printed
    .trim()
    .split("\n")
    .map((line) => {
      const [at = "", author] = line.split(" ");
      return { at: new Date(at).toISOString(), author };
    });
  const words = { id: "stockist", title: "Stockist", aliases: ["reseller"] };
  const expected: unknown = [
    {
      id: "stockist",
      versions: [
        { ...first, term: { ...words, description: "A store." } },
        {
          ...second,
          term: {
            ...words,
            topics: ["sales"],
            activation: "always",
            audience: { groups: ["finance"] },
            description: "A shop.",
          },
        },
      ],
    },
  ];
  const found: unknown = await legacyTerms(repoDir);
  expect(found).toEqual(expected);
});

it("follows a converted term into terms.yml, past edits to the others", async () => {
  const both = (text: string, vip: string) => entry("stockist", text) + entry("vip", vip);
  const repoDir = await repoWith(
    { [OLD]: entry("stockist", "Gone.") },
    { [OLD]: entry("vip", "One.") },
    { [OLD]: both("A store.", "One.") },
    { [OLD]: both("A shop.", "One.") },
    { [OLD]: both("A shop.", "Two.") },
    { [OLD]: undefined, [FILE]: term("A shop."), "terms/vip.md": term("Two.") },
    { [FILE]: term("A partner.") },
  );
  expect(await said(repoDir)).toEqual({
    stockist: ["A store.", "A shop.", "A partner."],
    vip: ["One.", "Two."],
  });
});

it("reads terms.yml where nothing has converted it, unsaved edits included", async () => {
  const repoDir = await repoWith(
    { [OLD]: entry("stockist", "A store.") },
    { [OLD]: entry("stockist", "A shop.") },
  );
  expect(await said(repoDir)).toEqual({ stockist: ["A store.", "A shop."] });
  await write(repoDir, { [OLD]: entry("stockist", "A partner.") + entry("vip", "New.") });
  expect(await said(repoDir)).toEqual({
    stockist: ["A store.", "A shop.", "A partner. (unsaved)"],
    vip: ["New. (unsaved)"],
  });
});

it("keeps the history of a conversion that isn't committed, or that left terms.yml", async () => {
  const repoDir = await repoWith(
    { [OLD]: entry("stockist", "A store.") },
    { [OLD]: entry("stockist", "A shop.") },
  );
  const whole = { stockist: ["A store.", "A shop."] };
  await write(repoDir, { [FILE]: term("A shop.") });
  expect(await said(repoDir)).toEqual(whole);
  await commitAll(repoDir, "Both");
  expect(await said(repoDir)).toEqual(whole);
  await write(repoDir, { [FILE]: term("Another.") });
  expect(await refusal(repoDir)).toStartWith(`conflict: ${FILE} and ${OLD} say `);

  const removed = await repoWith({ [OLD]: entry("stockist", "A shop.") });
  await write(removed, { [OLD]: undefined, [FILE]: term("A shop.") });
  expect(await said(removed)).toEqual({ stockist: ["A shop."] });
});

it("never brings back a removed term, or what an earlier one of the same name said", async () => {
  const repoDir = await repoWith(
    { [FILE]: term("Secret."), "terms/vip.md": term("Gone.") },
    { [FILE]: undefined, "terms/vip.md": undefined },
    { [FILE]: term("A shop.") },
  );
  expect(await said(repoDir)).toEqual({ stockist: ["A shop."] });
  await write(repoDir, { [FILE]: undefined });
  expect(await said(repoDir)).toEqual({});
  await commitAll(repoDir, "Remove");
  await write(repoDir, { [FILE]: term("Again.") });
  expect(await said(repoDir)).toEqual({ stockist: ["Again. (unsaved)"] });
});

it("reads the files alone in a folder with no commits of its own", async () => {
  const plain = await clientRepo(false);
  expect(await said(plain)).toEqual({});
  await write(plain, { [FILE]: term("A shop."), "terms/.DS_Store": "" });
  expect(await said(plain)).toEqual({ stockist: ["A shop. (unsaved)"] });
  await git(plain, ["init", "--quiet"]);
  expect(await said(plain)).toEqual({ stockist: ["A shop. (unsaved)"] });
});

it("refuses files that don't read, or that aren't terms", async () => {
  const outside = join(await clientRepo(false), "out.md");
  await writeFile(outside, term("Outside."));
  for (const [file, text] of [
    [FILE, "Broken.\n"],
    ["terms/Bad Name.md", term("A shop.")],
    ["terms/notes.txt", "A list."],
    [OLD, "stockist: [\n"],
    [OLD, entry("Bad Name", "A shop.")],
  ] as const) {
    const repoDir = await clientRepo(false);
    await write(repoDir, { [file]: text });
    expect(await refusal(repoDir)).toStartWith(`invalid_file: ${file}: `);
  }
  const linked = await clientRepo(false);
  await mkdir(join(linked, "terms"));
  await symlink(outside, join(linked, FILE));
  expect(await refusal(linked)).toStartWith(`invalid_file: ${FILE}: `);
});

it("leaves out a version it can't read and says so, unless it was an earlier term's", async () => {
  const broken = await repoWith(
    { [FILE]: term("A store.") },
    { [FILE]: "Broken.\n" },
    { [FILE]: term("A shop.") },
  );
  expect(await said(broken)).toEqual({ stockist: ["A store.", "A shop."] });
  expect(await legacyTerms(broken)).toMatchObject([{ incomplete: true }]);
  const before = await repoWith(
    { [FILE]: "Broken.\n" },
    { [FILE]: undefined },
    { [FILE]: term("A shop.") },
  );
  expect(await said(before)).toEqual({ stockist: ["A shop."] });
  expect((await legacyTerms(before))[0]).not.toHaveProperty("incomplete");
  // Whether a terms.yml that doesn't read had the term is unknown, so its history stops there.
  const old = await repoWith(
    { [OLD]: entry("stockist", "Another word.") },
    { [OLD]: "stockist: [\n" },
    { [OLD]: entry("stockist", "A shop.") },
  );
  expect(await said(old)).toEqual({ stockist: ["A shop."] });
  expect(await legacyTerms(old)).toMatchObject([{ incomplete: true }]);
});

it("credits nobody where a shallow clone stops", async () => {
  for (const files of [
    [{ [FILE]: term("A store.") }, { [FILE]: term("A shop.") }],
    [{ [OLD]: entry("stockist", "A store.") }, { [OLD]: entry("stockist", "A shop.") }],
  ]) {
    const repoDir = await repoWith(...files);
    const shallow = join(await clientRepo(false), "shallow");
    await git(repoDir, ["clone", "--quiet", "--depth=1", `file://${repoDir}`, shallow]);
    expect(await said(shallow)).toEqual({ stockist: ["A shop. (unsaved)"] });
    expect(await legacyTerms(shallow)).toMatchObject([{ incomplete: true }]);
  }
});

it("refuses when Git can't read the workspace's own history", async () => {
  const repoDir = await repoWith({ [FILE]: term("A shop.") });
  await rename(join(repoDir, ".git/objects"), join(repoDir, ".git/lost"));
  expect(await refusal(repoDir)).toMatch(/^upstream: .*Git history/);
  await rename(join(repoDir, ".git/lost"), join(repoDir, ".git/objects"));
  await appendFile(join(repoDir, ".git/config"), "[broken\n");
  expect(await refusal(repoDir)).toMatch(/^upstream: .*Git history/);
});
