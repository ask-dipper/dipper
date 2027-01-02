import { expect, it } from "bun:test";
import { says } from "./number-tags.ts";

it("reads a letter after a number as its scale only when it stands alone", () => {
  for (const words of ["12 bookings", "12 months", "12 kits", "12 métiers"]) {
    expect([words, says(words, 12)]).toEqual([words, true]);
  }
  expect(says("12 bookings", 12e9)).toBe(false);
  for (const words of ["$4.2M", "4.2 m", "$4.2mn", "4.2MM", "$4.2 million", "4.2m+"]) {
    expect([words, says(words, 4_200_000)]).toEqual([words, true]);
  }
  expect(says("$4.2bn", 4_200_000_000)).toBe(true);
  expect(says("$41.2K", 41_249)).toBe(true);
  expect(says("$41.2K", 41_251)).toBe(false);
});
