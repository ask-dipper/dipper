// Who a term reaches: only an admin says so, an edit that doesn't mention it keeps it, and nothing
// tells anyone else that the term is there.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import Type from "typebox";
import { Value } from "typebox/value";
import { resultOf, type Envelope } from "../calls/command.ts";
import { readModel } from "../model/model.ts";
import { modelUses } from "../model-uses.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll, logOf } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { checkTerm, revisionOf, termFile } from "../terms/file.ts";
import { Term } from "../terms/term.ts";
import { validateRepo } from "../validate-repo.ts";

const fake = salesCube();
/** An admin in finance. */
const MAYA = "maya@acme.com";
/** A developer in finance and marketing, and no admin. */
const OMAR = "omar@acme.com";
/** An editor in finance, and one in marketing. */
const LI = "li@acme.com";
const ANA = "ana@acme.com";
const FINANCE = { groups: ["finance"] };
const FALCON = {
  id: "falcon",
  title: "Falcon",
  aliases: ["secret drop"],
  description: "The deal, read from orders.count.",
};
const LOCKED = { ...FALCON, audience: FINANCE };
const refused = (code: string) => ({ ok: false, error: { code } });

let repoDir: string;
const run = async (email: string, name: string, input: object = {}) =>
  runCommand(name, input, fake.as(email, repoDir));
/** Runs it on the term as its file is now, so only what else the call says is in question. */
const change = async (email: string, name: string, input: object) => {
  const now = existsSync(join(repoDir, termFile("falcon"))) ? await saved() : undefined;
  return run(email, name, { ...input, ...(now !== undefined && { revision: revisionOf(now) }) });
};
/** The terms without their revisions, which every write changes. */
const words = (result: unknown) =>
  Value.Parse(Type.Array(Term), result).map(({ revision: _revision, ...term }) => term);
const wordsOf = (reply: Envelope) => words([resultOf(reply)])[0];
const saved = async () => readFile(join(repoDir, termFile("falcon")), "utf8");

beforeEach(async () => {
  repoDir = await clientRepo(true);
});

it("lets only an admin say who a term is for or that it is always given", async () => {
  for (const fields of [
    { audience: FINANCE },
    { activation: "always" },
    { activation: "always", alwaysFor: FINANCE },
  ]) {
    for (const name of ["term.preview", "term.publish"]) {
      expect(await run(OMAR, name, { ...FALCON, ...fields })).toMatchObject(refused("forbidden"));
    }
    expect(await run(MAYA, "term.preview", { ...FALCON, ...fields })).toMatchObject({ ok: true });
  }
  for (const fields of [{ audience: { groups: ["nobody"] } }, { alwaysFor: FINANCE }]) {
    expect(await change(MAYA, "term.publish", { ...FALCON, ...fields })).toMatchObject(
      refused("invalid_input"),
    );
  }
});

it("keeps who a term is for through an edit that doesn't say, and through a hand comment", async () => {
  await change(MAYA, "term.publish", LOCKED);
  const file = join(repoDir, termFile("falcon"));
  await writeFile(file, (await saved()).replace("audience:", "# Agreed with legal.\naudience:"));
  await commitAll(repoDir, "Comment");
  const edited = { ...FALCON, description: "Changed." };
  expect(wordsOf(await change(LI, "term.publish", edited))).toEqual({
    ...edited,
    audience: FINANCE,
  });
  expect(await saved()).toContain("# Agreed with legal.");
  // Nor may the editor widen it, by asking or by removing the term and adding it again.
  expect(await change(LI, "term.publish", { ...FALCON, audience: null })).toMatchObject(
    refused("forbidden"),
  );
  expect(await change(LI, "term.remove", { id: "falcon" })).toMatchObject(refused("forbidden"));
  expect(wordsOf(await change(MAYA, "term.publish", { ...FALCON, audience: null }))).toEqual(
    FALCON,
  );
});

it("refuses a file whose alwaysFor has no activation: always, or whose audience is empty", () => {
  const file = (fields: string) => `---\ntype: term\ntitle: Falcon\n${fields}---\n\nThe deal.\n`;
  const always = "alwaysFor: { groups: [finance] }\n";
  expect(checkTerm("falcon", file(`activation: always\n${always}`))).toHaveProperty("value");
  for (const fields of [always, `activation: on_demand\n${always}`, "audience: {}\n"]) {
    expect(checkTerm("falcon", file(fields))).toHaveProperty("problems");
  }
});

it("drops who always has a term when an admin turns always off", async () => {
  await change(MAYA, "term.publish", { ...FALCON, activation: "always", alwaysFor: FINANCE });
  const { description } = FALCON;
  expect(await change(LI, "term.publish", { ...FALCON, description })).toMatchObject(
    refused("forbidden"),
  );
  const off = { ...FALCON, activation: "on_demand" as const };
  expect(wordsOf(await change(MAYA, "term.publish", off))).toEqual(off);
});

it("says nothing of a term to anyone outside its audience", async () => {
  await change(MAYA, "term.publish", LOCKED);
  expect(words(resultOf(await run(LI, "term.list")))).toEqual([LOCKED]);
  expect(resultOf(await run(LI, "discover", { text: "secret drop" }))).toMatchObject({
    match: "exact",
    terms: [{ id: "falcon" }],
  });
  expect(resultOf(await run(ANA, "term.list"))).toEqual([]);
  for (const text of ["secret drop", "falcon", ""]) {
    expect(resultOf(await run(ANA, "discover", { text }))).toMatchObject({ terms: [] });
  }
  // Being an admin isn't being in the audience.
  expect(resultOf(await run("nia@acme.com", "term.list"))).toEqual([]);
  // A guess learns only that a word is taken, and can't write over or remove the term.
  const guesses = [FALCON, { id: "other", title: "Secret drop", description: "Mine." }];
  for (const guess of guesses) {
    const reply = await run(ANA, "term.publish", guess);
    expect(reply.ok).toBe(false);
    expect(JSON.stringify(reply)).not.toMatch(/The deal|finance/u);
  }
  expect(JSON.stringify(await run(ANA, "term.publish", guesses[1]))).not.toContain("falcon");
  expect(await run(ANA, "term.remove", { id: "falcon" })).toMatchObject(refused("not_found"));
  expect(await saved()).toContain("The deal");
});

it("keeps a restricted term's name out of the repo's history", async () => {
  await change(MAYA, "term.publish", FALCON);
  await change(MAYA, "term.publish", { ...LOCKED, title: "Osprey" });
  await change(LI, "term.publish", { ...FALCON, title: "Kestrel" });
  await change(MAYA, "term.remove", { id: "falcon" });
  expect((await logOf(repoDir)).slice(0, 4)).toEqual([
    "maya@acme.com: Remove a restricted term",
    "li@acme.com: Change a restricted term",
    "maya@acme.com: Change a restricted term",
    'maya@acme.com: Add term "Falcon"',
  ]);
});

it("counts a term the person can't read among what uses a metric", async () => {
  await change(MAYA, "term.publish", LOCKED);
  const uses = async (email: string) =>
    modelUses(fake.as(email, repoDir), await readModel(repoDir)).member("orders.count");
  expect(await uses(LI)).toContain("the term falcon");
  const said = await uses(ANA);
  expect(said).toContain("one term you can't open");
  expect(said.join()).not.toContain("falcon");
});

it("names only terms the person may read when files have problems", async () => {
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  await mkdir(join(repoDir, "terms"));
  const header = "---\ntype: term\ntitle: Falcon\n";
  await writeFile(
    join(repoDir, "terms/hidden_one.md"),
    `${header}audience: { admins: true }\n---\n\nThe deal.\n`,
  );
  await writeFile(join(repoDir, "terms/shown.md"), `${header}---\n\nA bird.\n`);
  const reply = await run(OMAR, "term.list");
  expect(reply).toMatchObject(refused("invalid_file"));
  expect(JSON.stringify(reply)).not.toMatch(/hidden_one|falcon/iu);

  const context = fake.as(OMAR, repoDir);
  const files = async (whole: Parameters<typeof validateRepo>[0]) =>
    (await validateRepo(whole)).filter(({ file }) => file.startsWith("terms"));
  const told = await files(context);
  expect(told.map(({ file, problems }) => [file, problems.length])).toEqual([
    ["terms", 1],
    ["terms/shown.md", 1],
  ]);
  expect(JSON.stringify(told)).not.toContain("hidden_one");
  // Someone with the files, running dipper validate, sees which.
  const { repoDir: dir, cube } = context;
  expect(JSON.stringify(await files({ repoDir: dir, cube }))).toContain("hidden_one");
});

it("refuses a change or a removal when the file isn't the one the person saw", async () => {
  const conflict = refused("conflict");
  const listed = async () => {
    const reply = resultOf(await run(MAYA, "term.list"));
    return Value.Parse(Type.Array(Term), reply)[0]?.revision;
  };
  const stale = revisionOf("Another file.");
  // A new term has none, and one given for a term that is gone doesn't bring it back.
  expect(await run(MAYA, "term.publish", { ...FALCON, revision: stale })).toMatchObject(conflict);
  const added = await run(MAYA, "term.publish", FALCON);
  const first = await listed();
  expect(added).toMatchObject({ ok: true, result: { revision: first } });

  // Someone narrows who reads it while the approval waits: every field of the file counts.
  expect(await run(MAYA, "term.publish", { ...LOCKED, revision: first })).toMatchObject({
    ok: true,
  });
  const locked = await saved();
  for (const revision of [first, stale, undefined]) {
    const given = revision === undefined ? {} : { revision };
    expect(await run(MAYA, "term.publish", { ...FALCON, ...given })).toMatchObject(conflict);
    expect(await run(MAYA, "term.remove", { id: "falcon", ...given })).toMatchObject(conflict);
  }
  expect(await saved()).toBe(locked);

  // The preview says which version it compared, and takes the call as it will be made.
  const revision = await listed();
  const preview = resultOf(await run(MAYA, "term.preview", { ...FALCON, revision }));
  expect(preview).toMatchObject({ replaces: { revision }, term: { audience: FINANCE } });
  expect(preview).not.toHaveProperty("term.revision");
  expect(await run(MAYA, "term.remove", { id: "falcon", revision })).toMatchObject({ ok: true });
  expect(await run(MAYA, "term.publish", { ...FALCON, revision })).toMatchObject(conflict);
  expect(existsSync(join(repoDir, termFile("falcon")))).toBe(false);
});
