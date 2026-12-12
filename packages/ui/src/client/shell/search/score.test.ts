import { expect, test } from "bun:test";
import { matchScore } from "./score.ts";

test("matches a title by its words, whatever the case", () => {
  expect(matchScore("Net revenue", "revenue")).toBeGreaterThan(0);
  expect(matchScore("Net revenue", "NET REV")).toBeGreaterThan(0);
  expect(matchScore("Daily pulse", "revenue")).toBe(0);
});

test("matches an alias as well as the title", () => {
  expect(matchScore("Net revenue", "sales")).toBe(0);
  expect(matchScore("Net revenue", "sales", ["sales", "turnover"])).toBeGreaterThan(0);
});

test.each([
  ["a wrong letter", "revenux"],
  ["two swapped letters", "revneue"],
])("allows one typo: %s", (_kind, typed) => {
  expect(matchScore("Net revenue", typed)).toBeGreaterThan(0);
});

test("allows one typo in an alias", () => {
  expect(matchScore("Net revenue", "turnovar", ["turnover"])).toBeGreaterThan(0);
});

test("allows no second typo", () => {
  expect(matchScore("Net revenue", "revxnux")).toBe(0);
  expect(matchScore("Daily pulse", "dialy pulze")).toBe(0);
});

test("a typo doesn't let letters scattered across a name match", () => {
  expect(matchScore("Contribution margin", "return")).toBe(0);
});

test("ranks a match with a typo under one without", () => {
  expect(matchScore("Returns", "returns")).toBeGreaterThan(matchScore("Return rate", "returns"));
  expect(matchScore("Return rate", "returns")).toBeGreaterThan(0);
});

test("forgives no typo in a short query", () => {
  expect(matchScore("Tax", "tex")).toBe(0);
});

test("an empty query matches everything", () => {
  expect(matchScore("Net revenue", "  ")).toBe(1);
});
