import { describe, expect, it } from "bun:test";
import { stackExtent } from "./value-extents.ts";

describe("stackExtent", () => {
  it("counts missing values as zero and keeps each side of the stack separate", () => {
    const rows = [
      { a: -4, b: Number.NaN, c: 2, d: -3 },
      { a: 6, b: -1, c: null, d: 5 },
    ];
    expect(stackExtent(rows, ["a", "b", "c", "d"])).toEqual({ min: -7, max: 11 });
  });
});
