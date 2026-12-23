import { expect, it } from "bun:test";
import { fileOf } from "./offer.ts";

const offer = { name: "Share", columns: ["a"], rows: [{ a: 1 }] };

it("writes cells with no value as empty ones, and leaves out keys that aren't columns", () => {
  const rows = [{ a: 0 / 0, b: 1 }, { a: undefined }, { a: 1 / 0 }, {}, { a: 0 }];
  expect(fileOf({ ...offer, rows }).rows).toEqual([
    { a: null },
    { a: null },
    { a: null },
    { a: null },
    { a: 0 },
  ]);
});

it("says why rows can't be a file", () => {
  const day: object = { a: new Date(0) };
  const rows = Array.from({ length: 10_001 }, () => ({ a: 1 }));
  expect(() => fileOf({ ...offer, rows })).toThrow(
    "offerDownload: it has 10,001 rows, and a file holds at most 10,000.",
  );
  expect(() => fileOf({ ...offer, name: "" })).toThrow("name must have 1 to 120 characters");
  expect(() => fileOf({ ...offer, columns: [] })).toThrow("give 1 to 200 columns");
  expect(() => fileOf({ ...offer, rows: [{ a: 1 }, { ...day }] })).toThrow(
    "row 2, a must be text, a number, true, false or null.",
  );
});
