import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { checkTerms, clashesWithCubeModel, readTerms } from "./file.ts";

const wholesale = {
  id: "wholesale_account",
  title: "Wholesale account",
  aliases: ["stockist", "retailer"],
  description: "A store that buys at wholesale prices.",
};

describe("checkTerms", () => {
  it("reads each term with its id, sorted by id", () => {
    const text = [
      "wholesale_account:",
      "  title: Wholesale account",
      "  aliases: [stockist, retailer]",
      "  description: A store that buys at wholesale prices.",
      "gift_card:",
      "  title: Gift card",
      "  description: A card a customer buys to spend later.",
    ].join("\n");
    expect(checkTerms(text)).toEqual({
      value: [
        {
          id: "gift_card",
          title: "Gift card",
          description: "A card a customer buys to spend later.",
        },
        wholesale,
      ],
    });
  });

  it("needs a description and refuses fields it doesn't know", () => {
    expect(checkTerms("gift_card: { title: Gift card }\n")).toMatchObject({
      problems: [expect.stringContaining("description")],
    });
    expect(
      checkTerms("gift_card: { title: Gift card, description: A card., owner: maya }\n"),
    ).toMatchObject({ problems: [expect.stringContaining("owner")] });
  });

  it("refuses a name two terms share, however each writes it", () => {
    const text = [
      "wholesale_account: { title: Wholesale account, aliases: [Retailer], description: A store. }",
      "retail_partner: { title: Retail partner, aliases: [retailer!], description: A partner. }",
    ].join("\n");
    expect(checkTerms(text)).toEqual({
      problems: [
        'The terms retail_partner, wholesale_account are all called "retailer". Give the word to one term.',
      ],
    });
  });

  it("refuses a name two terms share in the singular and the plural", () => {
    const text = [
      "wholesale_account: { title: Wholesale account, aliases: [stockist], description: A store. }",
      "retail_partner: { title: Retail partner, aliases: [Stockists], description: A partner. }",
    ].join("\n");
    expect(checkTerms(text)).toEqual({
      problems: [
        'The terms retail_partner, wholesale_account are all called "stockist". Give the word to one term.',
      ],
    });
  });

  it("lets a term repeat its own title as an alias", () => {
    expect(
      checkTerms("gift_card: { title: Gift card, aliases: [gift card], description: A card. }\n"),
    ).toMatchObject({ value: [{ id: "gift_card" }] });
  });
});

describe("readTerms", () => {
  it("has no terms when the repo has no terms.yml", async () => {
    expect(await readTerms(await mkdtemp(join(tmpdir(), "dipper-terms-")))).toEqual([]);
  });

  it("fails with the file's problems, so no question is answered without its terms", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-terms-"));
    await writeFile(join(repoDir, "terms.yml"), "gift_card: { title: Gift card }\n");
    expect(await rejectionOf(readTerms(repoDir))).toMatchObject({ code: "invalid_file" });
    expect((await rejectionOf(readTerms(repoDir))).message).toMatch(
      /^terms\.yml has problems.*Run dipper validate\.$/,
    );
  });
});

describe("clashesWithCubeModel", () => {
  it("warns about each term name a metric or dimension also has, once per name", () => {
    expect(
      clashesWithCubeModel(
        [wholesale],
        [
          { name: "orders.count", kind: "measure", title: "Count" },
          { name: "orders.retailer", kind: "dimension", title: "Retailer" },
          { name: "visits.retailer", kind: "dimension", title: "Store", aliases: ["RETAILER"] },
        ],
      ),
    ).toEqual([
      'The term wholesale_account shares the name "retailer" with orders.retailer, visits.retailer, so discover asks which one a question means. Once the data has arrived, move the word to the metric or dimension and remove the term.',
    ]);
  });

  it("lists each matching member once and in name order, even across repeated aliases", () => {
    expect(
      clashesWithCubeModel(
        [{ ...wholesale, aliases: ["retailers", "---"] }],
        [
          {
            name: "visits.store",
            kind: "dimension",
            title: "Retailer",
            aliases: ["RETAILERS", "retailer!", "..."],
          },
          { name: "orders.store", kind: "dimension", title: "Store", aliases: ["retailer"] },
          { name: "visits.store", kind: "dimension", title: "Retailer" },
        ],
      ),
    ).toEqual([
      'The term wholesale_account shares the name "retailers" with orders.store, visits.store, so discover asks which one a question means. Once the data has arrived, move the word to the metric or dimension and remove the term.',
    ]);
  });

  it("doesn't warn about a member whose name only holds a term name", () => {
    expect(
      clashesWithCubeModel(
        [wholesale],
        [{ name: "orders.retailer_count", kind: "measure", title: "Retailer count" }],
      ),
    ).toEqual([]);
  });
});
