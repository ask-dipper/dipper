import * as cmdk from "cmdk";
import { expect, test, vi } from "bun:test";
import { matchScore, nameScore } from "./name-score.ts";

test("retries only the missing letter and skips impossible corrections", () => {
  const filter = vi.spyOn(cmdk, "defaultFilter");
  expect(matchScore("Net revenue", "Turnovxr", ["turnover"])).toBeGreaterThan(0);
  expect(filter.mock.calls.map(([, query]) => query)).toEqual(["Turnovxr", "Turnovr"]);
  filter.mockClear();
  expect(matchScore("Net revenue", "Turnovxx", ["turnover"])).toBe(0);
  expect(filter).toHaveBeenCalledTimes(1);
});

test("keeps cmdk's punctuation, repeated letters, and Unicode matching", () => {
  expect(matchScore("New York", "new-york")).toBeGreaterThan(0);
  expect(matchScore("Orders", "orrders")).toBeGreaterThan(0);
  expect(matchScore("Café", "cafés")).toBeGreaterThan(0);
});

test("a repeated letter after a dotted capital I cannot send cmdk into unbounded recursion", () => {
  expect(matchScore("İstanbul", "İstanbull")).toBeGreaterThan(0);
  expect(matchScore("İstanbul", "İstanbul")).toBe(1);
  expect(matchScore("İade", "İz")).toBe(0);
  expect(matchScore("City", "İstanbull", ["İstanbul"])).toBeGreaterThan(0);
});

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

test("chat ranks known names without the search box's extra typo retry", () => {
  expect(nameScore("Net revenue", "revenux", [])).toBe(0);
  expect(matchScore("Net revenue", "revenux")).toBeGreaterThan(0);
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
