import { expect, it } from "bun:test";
import { preferenceDocument, preferenceProblem } from "./document.ts";

const good = { category: "store", value: "US store", document: null };
const document = preferenceDocument("store", "US store");

it("finds nothing wrong with a good preference, with or without a document", () => {
  expect(preferenceProblem(good)).toBeUndefined();
  expect(preferenceProblem({ ...good, value: "a".repeat(500) })).toBeUndefined();
  expect(preferenceProblem({ ...good, value: "", document })).toBeUndefined();
});

it.each([
  ["bad_category", { category: "My Private Store" }],
  ["bad_category", { category: "" }],
  ["bad_category", { category: "a".repeat(81) }],
  ["blank_words", { value: "" }],
  ["blank_words", { value: " \n" }],
  ["too_long", { value: "a".repeat(501) }],
  ["unreadable_document", { document: "Private" }],
  ["unreadable_document", { category: "region", document }],
  ["blank_words", { document: document.replace("US store", " ") }],
  ["too_long", { document: document.replace("US store", "a".repeat(501)) }],
])("says only %s of a bad one", (code, bad) => {
  expect(preferenceProblem({ ...good, ...bad })).toBe(code);
});
