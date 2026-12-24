import { describe, expect, it } from "bun:test";
import { says } from "./number-tags.ts";

describe("says", () => {
  it.each([
    ["1,204 orders", 1204],
    ["1,204 blankets", 1204],
    ["12 members", 12],
    ["8 bundles", 8],
    ["5 kits", 5],
    ["3 months", 3],
    ["8 B2B orders", 8],
    ["5 métiers", 5],
    ["$41.2K", 41_249],
    ["$1.2M sales", 1_200_000],
    ["3 thousand", 3000],
    ["12%", 0.12],
    ["12%pts", 12],
    ["$4bn", 4e9],
    ["$4mm", 4e6],
    ["$4mn", 4e6],
    ["4 mil", 4e6],
    ["4 millions", 4e6],
  ])("reads %s as %d", (words, value) => {
    expect(says(words, value)).toBe(true);
  });

  it("doesn't take a noun's first letter as a unit", () => {
    expect(says("12 members", 12e6)).toBe(false);
    expect(says("$1.2M", 1.2)).toBe(false);
  });
});
