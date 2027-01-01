import { expect, it } from "bun:test";
import { areaCodes } from "../geo/geo-file.ts";

it("reuses the shipped codes for each map level without mixing five-digit areas", () => {
  for (const [level, size, example] of [
    ["state", 51, "CA"],
    ["county", 3144, "06037"],
    ["metro", 387, "31080"],
    ["city", 32041, "0644000"],
  ] as const) {
    const codes = areaCodes(level);
    expect(codes.size).toBe(size);
    expect(codes.has(example)).toBe(true);
    expect(areaCodes(level)).toBe(codes);
  }
  expect(areaCodes("county").has("31080")).toBe(false);
  expect(areaCodes("metro").has("06037")).toBe(false);
});
