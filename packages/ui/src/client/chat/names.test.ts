// Which words of a typed question name metrics and dimensions, and how they are tagged when sent.
import { describe, expect, it } from "bun:test";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { choicesIn, taggedIn, vocabularyOf, withTags } from "./names.ts";

/** Acme's metrics, with "revenue" as a word for gross revenue too, so it names two. */
const TWO_REVENUES = ACME_METRICS.metrics.map((metric) =>
  metric.name === "sales.gross_revenue"
    ? { ...metric, aliases: [...metric.aliases, "revenue"] }
    : metric,
);
const VOCABULARY = vocabularyOf(TWO_REVENUES);
const NONE = new Map<string, string>();

describe("names in a typed question", () => {
  it("can rank ambiguous names with a dotted capital I and a doubled final letter", () => {
    const metrics = TWO_REVENUES.slice(0, 2).map((metric) => ({
      ...metric,
      title: "İstanbul staff",
    }));
    const [tag] = taggedIn("İstanbul staff", vocabularyOf(metrics), NONE);
    expect(tag?.words).toBe("İstanbul staff");
    expect(tag?.candidates).toHaveLength(2);
  });

  it("tags a word that names one metric or dimension, plurals too", () => {
    const text = "Refund and orders by sales channels";
    const tagged = taggedIn(text, VOCABULARY, NONE);
    expect(tagged.map(({ words, meaning }) => [words, meaning?.name])).toEqual([
      ["Refund", "sales.returns"],
      ["orders", "orders.count"],
      // A dimension means the same in every cube that has it, so the first by name stands for it.
      ["sales channels", "budget.sales_channel"],
    ]);
    expect(withTags(text, tagged)).toBe(
      "[Refund](metric:sales.returns) and [orders](metric:orders.count) by [sales channels](metric:budget.sales_channel)",
    );
  });

  it("tags none of the skill name a question starts with, so the skill still runs", () => {
    const text = "/returns-check orders last week";
    expect(withTags(text, taggedIn(text, VOCABULARY, NONE))).toBe(
      "/returns-check [orders](metric:orders.count) last week",
    );
  });

  it("holds a choice an earlier question's tag made", () => {
    const choices = choicesIn(["How was [Revenue](metric:sales.gross_revenue) last week?"]);
    const text = "And revenue this week?";
    expect(withTags(text, taggedIn(text, VOCABULARY, choices))).toBe(
      "And [revenue](metric:sales.gross_revenue) this week?",
    );
  });

  it("tags no words that hold a tag's own brackets", () => {
    expect(
      taggedIn("sales (channel) and orders", VOCABULARY, NONE).map(({ words }) => words),
    ).toEqual(["orders"]);
  });
});
