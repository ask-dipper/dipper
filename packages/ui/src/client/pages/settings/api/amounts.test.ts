import { expect, it } from "bun:test";
import { amountText, numberOf, price, tinyUsd } from "./amounts.ts";

it("reads the amounts people type, and nothing else", () => {
  expect(numberOf(" $1,250.50 ")).toBe(1250.5);
  expect(numberOf("0")).toBe(0);
  expect(numberOf(".5")).toBe(0.5);
  for (const text of ["", "ten", "-5", "1e3", "5 dollars", "."]) {
    expect(numberOf(text)).toBeUndefined();
  }
});

it("writes a small price whole, so it never reads as free", () => {
  expect([3, 0.25, 0.075].map(price)).toEqual(["$3", "$0.25", "$0.075"]);
  expect(tinyUsd(0.00042)).toBe("$0.00042");
  expect([null, 150, 12.5].map(amountText)).toEqual(["", "150", "12.50"]);
});
