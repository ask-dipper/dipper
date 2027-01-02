import { expect, it } from "bun:test";
import { parseAxisBound, parsed } from "./numbers.ts";

it.each([
  ["$50,000", 50_000],
  ["-1,250,000.5", -1_250_000.5],
  ["12.", 12],
  ["+.5", 0.5],
  ["1.1%", 0.011],
])("reads %p as %p", (typed, value) => {
  expect(parsed(typed)).toBe(value);
  expect(parseAxisBound(typed, false)).toBe(value);
});

it("reads a bound on a percent axis as a percent, with or without the sign", () => {
  expect(parseAxisBound("1.1", true)).toBe(0.011);
  expect(parseAxisBound("2,500%", true)).toBe(25);
  expect(parseAxisBound("$5", true)).toBeUndefined();
});

it.each(["1,5", "1.000,50", "1,00", ",", "", "ten"])("can't read %p", (typed) => {
  expect(parsed(typed)).toBeUndefined();
  expect(parseAxisBound(typed, true)).toBeUndefined();
});
