// Tests that a question's names are found the same way for the agent and in the ask box.
import { expect, test } from "bun:test";
import { namedIn, spansIn } from "./match-names.ts";

test.each([
  ["Net™ sales", "Net™ sales"],
  ["Net™ sales", "net sales"],
  ["½ price orders", "½ price orders"],
  ["Caf\u00e9 sales", "Cafe\u0301 sales"],
  ["Cafe\u0301 sales", "Caf\u00e9 sales"],
])("A metric titled %s is named by %s.", (title, typed) => {
  const entries = [{ name: "orders.found", kind: "measure" as const, title }];
  const text = `Show ${typed} by week`;
  expect([...namedIn(text, entries).exact]).toEqual(["orders.found"]);
  expect(spansIn(text, entries)).toEqual([
    { from: 5, to: 5 + typed.length, words: typed, names: ["orders.found"] },
  ]);
});
