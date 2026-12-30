import { expect, it } from "bun:test";
import { brandProblem } from "./brand-context.ts";

const HEADER = "---\ntype: brand\ntitle: Brand context\n---\n";

it.each([
  [undefined, { text: "We sell tents.", document: null }],
  [undefined, { text: "", document: `${HEADER}We sell tents.` }],
  ["blank_words", { text: "", document: null }],
  ["blank_words", { text: " \n", document: null }],
  ["blank_words", { text: "", document: `${HEADER} \n` }],
  [undefined, { text: "a".repeat(20_000), document: null }],
  ["too_long", { text: "a".repeat(20_001), document: null }],
  ["unreadable_document", { text: "", document: "Private" }],
  ["unreadable_document", { text: "", document: "---\ntype: brand\nprivate: x\n---\nTents." }],
])("says %s of a saved version, and nothing it holds", (code, row) => {
  expect(brandProblem(row)).toBe(code);
});
