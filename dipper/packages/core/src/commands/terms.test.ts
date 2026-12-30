import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { resultOf } from "../calls/command.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll, logOf } from "../test/client-repo.ts";
import { revisionOf } from "../terms/file.ts";
import { salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();
const STOCKIST = {
  id: "wholesale_account",
  title: "Wholesale account",
  topics: ["Retail: trade"],
  aliases: ["stockist"],
  description: "# Who\n\n---\n\n- Buys to **resell**.",
};

const SAYS_WHICH: unknown = expect.stringContaining("stockist");

async function setup() {
  const repoDir = await clientRepo(true);
  const context = fake.as("omar@acme.com", repoDir);
  const run = async (name: string, input: unknown = {}) => runCommand(name, input, context);
  const file = join(repoDir, "terms/wholesale_account.md");
  const now = async () => ({ revision: revisionOf(await readFile(file, "utf8")) });
  return { repoDir, run, file, now };
}

it("keeps each term in its own Markdown file, through a change and a removal", async () => {
  const { repoDir, run, file, now } = await setup();
  const before = await logOf(repoDir);
  expect(resultOf(await run("term.preview", STOCKIST))).toMatchObject({ replaces: null });
  expect(existsSync(file)).toBe(false);
  expect(resultOf(await run("term.publish", STOCKIST))).toEqual({
    ...STOCKIST,
    ...(await now()),
  });
  expect(resultOf(await run("term.list"))).toEqual([{ ...STOCKIST, ...(await now()) }]);
  const written = await readFile(file, "utf8");
  expect(written.startsWith("---\ntype: term\ntitle: Wholesale account\n")).toBe(true);
  expect(written.endsWith(`---\n\n${STOCKIST.description}\n`)).toBe(true);

  // A comment someone wrote by hand stays when only the title changes.
  await writeFile(file, written.replace("type: term", "# Agreed in May.\ntype: term"));
  await commitAll(repoDir, "Comment");
  const [commented = ""] = await logOf(repoDir);
  const { topics: _topics, ...renamed } = { ...STOCKIST, title: "Trade account" };
  expect(resultOf(await run("term.preview", renamed))).toMatchObject({ replaces: STOCKIST });
  await run("term.publish", { ...renamed, ...(await now()) });
  expect(resultOf(await run("term.list"))).toEqual([{ ...renamed, ...(await now()) }]);
  expect(await readFile(file, "utf8")).toContain("# Agreed in May.");

  const last = await now();
  expect(resultOf(await run("term.remove", { id: STOCKIST.id, ...last }))).toEqual({
    ...renamed,
    ...last,
  });
  expect(existsSync(join(repoDir, "terms"))).toBe(false);
  expect(await logOf(repoDir)).toEqual([
    'omar@acme.com: Remove term "Trade account"',
    'omar@acme.com: Change term "Trade account"',
    commented,
    'omar@acme.com: Add term "Wholesale account"',
    ...before,
  ]);
});

it("refuses a term it couldn't read back, leaving no file", async () => {
  const { repoDir, run } = await setup();
  for (const wrong of [
    { title: undefined },
    { title: "" },
    { title: " Padded" },
    { title: "Two\nlines" },
    { aliases: ["a", "a"] },
    { topics: [" "] },
    { description: " \n " },
    { id: "../access" },
    { type: "event" },
  ]) {
    expect(await run("term.publish", { ...STOCKIST, ...wrong })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  }
  expect(await run("term.remove", { id: "../access" })).toMatchObject({ ok: false });
  expect(existsSync(join(repoDir, "terms"))).toBe(false);
  expect(existsSync(join(repoDir, "access.yaml"))).toBe(true);
});

it("gives a word to one term, across files", async () => {
  const { run, now } = await setup();
  await run("term.publish", STOCKIST);
  const other = { id: "stockist", title: "Stockist", description: "Another." };
  for (const name of ["term.preview", "term.publish"]) {
    expect(await run(name, other)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: SAYS_WHICH },
    });
  }
  expect(resultOf(await run("term.list"))).toHaveLength(1);
  // The same term may keep its own words.
  expect(
    await run("term.publish", { ...STOCKIST, ...(await now()), description: "New." }),
  ).toMatchObject({
    ok: true,
  });
});

it("won't publish beside a term file with problems", async () => {
  const { repoDir, run } = await setup();
  await mkdir(join(repoDir, "terms"));
  await writeFile(join(repoDir, "terms/vip.md"), "---\ntype: note\ntitle: VIP\n---\n\nTop.\n");
  expect(await run("term.publish", STOCKIST)).toMatchObject({
    ok: false,
    error: { code: "invalid_file" },
  });
});
