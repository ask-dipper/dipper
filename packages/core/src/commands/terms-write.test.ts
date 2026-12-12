// term.preview, term.publish, and term.remove over made-up client repos.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepo, clientRepoWith, failed, logOf } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const TERMS = `# Acme's words with no data yet.
wholesale_account:
  title: Wholesale account
  aliases: [stockist, retailer]
  description: A store that buys from Acme at wholesale prices to resell.

# Coming with the loyalty app.
loyalty_tier:
  title: Loyalty tier
  description: A customer's level in the loyalty program.
`;

const DROP = {
  id: "the_drop",
  title: "The drop",
  aliases: ["monthly drop"],
  description: "The limited release on the first Thursday of each month.",
};

const fake = fakeCube();

beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.average_order_value", kind: "measure", meta: { aliases: ["AOV"] } },
  ]);
});

/** A client repo with TERMS, committed when it has history. */
const repoWithTerms = async (history: boolean, terms = TERMS): Promise<string> =>
  clientRepoWith("terms.yml", terms, history);

const { as } = fake;
const termsIn = async (repoDir: string) => readFile(join(repoDir, "terms.yml"), "utf8");

describe("term.preview", () => {
  it("returns the term as it would be saved, and writes nothing", async () => {
    const repoDir = await repoWithTerms(true);
    expect(await runCommand("term.preview", DROP, as("li@acme.com", repoDir))).toEqual({
      ok: true,
      result: { term: DROP, replaces: null, warnings: [] },
    });
    expect(await termsIn(repoDir)).toBe(TERMS);
  });

  it("names the term it would change", async () => {
    const repoDir = await repoWithTerms(false);
    const change = { id: "loyalty_tier", title: "Loyalty level", description: "A level." };
    expect(await runCommand("term.preview", change, as("li@acme.com", repoDir))).toEqual({
      ok: true,
      result: {
        term: change,
        replaces: {
          id: "loyalty_tier",
          title: "Loyalty tier",
          description: "A customer's level in the loyalty program.",
        },
        warnings: [],
      },
    });
  });

  it("warns when a name is a metric's, which a word with data should be", async () => {
    const repoDir = await repoWithTerms(false);
    const aov = { id: "basket", title: "Basket size", aliases: ["AOV"], description: "Spend." };
    expect(await runCommand("term.preview", aov, as("li@acme.com", repoDir))).toEqual({
      ok: true,
      result: {
        term: aov,
        replaces: null,
        warnings: [
          'The term basket shares the name "AOV" with orders.average_order_value, so discover asks which one a question means. Once the data has arrived, move the word to the metric or dimension and remove the term.',
        ],
      },
    });
  });
});

describe("term.publish", () => {
  it("adds the term, keeps the file's comments and other terms, and commits as the person", async () => {
    const repoDir = await repoWithTerms(true);
    expect(await runCommand("term.publish", DROP, as("li@acme.com", repoDir))).toEqual({
      ok: true,
      result: DROP,
    });
    expect(await termsIn(repoDir)).toBe(`${TERMS}the_drop:
  title: The drop
  aliases: [monthly drop]
  description: The limited release on the first Thursday of each month.
`);
    expect(await logOf(repoDir)).toEqual([
      'li@acme.com: Add term "The drop"',
      "setup@acme.com: Add terms",
      "setup@acme.com: Start",
    ]);
  });

  it("changes the term with its id in place, under its comment", async () => {
    const repoDir = await repoWithTerms(true);
    const change = { id: "loyalty_tier", title: "Loyalty level", description: "A level." };
    await runCommand("term.publish", change, as("li@acme.com", repoDir));
    expect(await termsIn(repoDir)).toBe(
      TERMS.replace(
        "  title: Loyalty tier\n  description: A customer's level in the loyalty program.",
        "  title: Loyalty level\n  description: A level.",
      ),
    );
    expect(await logOf(repoDir)).toContain('li@acme.com: Change term "Loyalty level"');
  });

  it("starts terms.yml when the repo has none", async () => {
    const repoDir = await clientRepo(false);
    await runCommand("term.publish", DROP, as("li@acme.com", repoDir));
    expect(await runCommand("term.list", {}, as("sam@acme.com", repoDir))).toEqual({
      ok: true,
      result: [DROP],
    });
  });

  it("refuses a name another term has, and writes nothing", async () => {
    const repoDir = await repoWithTerms(false);
    const shared = { ...DROP, aliases: ["Stockist"] };
    expect(await runCommand("term.publish", shared, as("li@acme.com", repoDir))).toEqual(
      failed(
        "invalid_input",
        'The terms the_drop, wholesale_account are all called "stockist". Give the word to one term.',
      ),
    );
    expect(await termsIn(repoDir)).toBe(TERMS);
  });

  it("won't build on a terms.yml with problems", async () => {
    const repoDir = await repoWithTerms(false, "wholesale_account: [not, a, term]\n");
    expect(await runCommand("term.publish", DROP, as("li@acme.com", repoDir))).toMatchObject({
      ok: false,
      error: { code: "invalid_file" },
    });
  });

  it("is for editors", async () => {
    const repoDir = await repoWithTerms(false);
    expect(await runCommand("term.publish", DROP, as("sam@acme.com", repoDir))).toEqual(
      failed("forbidden", "term.publish needs the editor role or higher."),
    );
  });
});

describe("term.remove", () => {
  it("removes the term with its comment, and commits as the person", async () => {
    const repoDir = await repoWithTerms(true);
    expect(
      await runCommand("term.remove", { id: "loyalty_tier" }, as("li@acme.com", repoDir)),
    ).toEqual({
      ok: true,
      result: {
        id: "loyalty_tier",
        title: "Loyalty tier",
        description: "A customer's level in the loyalty program.",
      },
    });
    expect(await termsIn(repoDir)).toBe(TERMS.slice(0, TERMS.indexOf("\n\n# Coming") + 1));
    expect(await logOf(repoDir)).toContain('li@acme.com: Remove term "Loyalty tier"');
  });

  it("keeps the file's comment when it removes the first term", async () => {
    const repoDir = await repoWithTerms(false);
    await runCommand("term.remove", { id: "wholesale_account" }, as("li@acme.com", repoDir));
    expect(await termsIn(repoDir)).toBe(`# Acme's words with no data yet.
# Coming with the loyalty app.
loyalty_tier:
  title: Loyalty tier
  description: A customer's level in the loyalty program.
`);
  });

  it("says when there is no such term", async () => {
    const repoDir = await repoWithTerms(false);
    expect(await runCommand("term.remove", { id: "nope" }, as("li@acme.com", repoDir))).toEqual(
      failed("not_found", "There is no term nope."),
    );
  });
});
