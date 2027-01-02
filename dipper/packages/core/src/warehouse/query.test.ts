import { expect, it } from "bun:test";
import { unpack } from "./query.ts";

it("reads DuckDB's bare NaN and Infinity as null, and leaves the words alone in text", () => {
  const row = String.raw`{"ratio":NaN,"list":[1,-Infinity],"note":"x, NaN, y","said":"\", Infinity, \\"}`;
  expect(unpack(row)).toEqual({
    ratio: null,
    list: [1, null],
    note: "x, NaN, y",
    said: '", Infinity, \\',
  });
});

it("reads a long text full of escapes beside a NaN", () => {
  const note = "x\n".repeat(5_000_000);
  // Compared as a boolean: a failure would print both texts.
  expect(unpack(`{"note":${JSON.stringify(note)},"ratio":NaN}`)["note"] === note).toBe(true);
});

it("refuses a row cut off inside a text at once", () => {
  expect(() => unpack(`{"ratio":NaN,"note":"${"x".repeat(100_000)}`)).toThrow(SyntaxError);
});
