import { expect, it } from "bun:test";
import { readThreshold } from "./threshold.ts";

it.each([
  ["50", 50],
  [" 1,000 ", 1000],
  ["1,234,567.5", 1_234_567.5],
  ["$1000", 1000],
  ["-$1,250.50", -1250.5],
  ["$ -5", -5],
  ["−3", -3],
  [".5", 0.5],
  ["7.", 7],
])("reads %p as %p", (text, value) => {
  expect(readThreshold(text, { title: "Net revenue" })).toEqual({ value });
});

it.each([
  ["2", 0.02],
  ["8%", 0.08],
  ["2.3", 0.023],
  ["2.3 %", 0.023],
  ["0.07", 0.0007],
  ["-1.1", -0.011],
  ["29", 0.29],
  ["1,000", 10],
])("reads %p of a percent as the fraction %p", (text, value) => {
  expect(readThreshold(text, { title: "Refund rate", format: "percent" })).toEqual({ value });
});

it.each(["1,00", "1.000,50", "1,5", "ten", "1 000", "10k", "$", "%", "5$", "0x10", "1e3", "--2"])(
  "says it can't read %p",
  (text) => {
    expect(readThreshold(text, { title: "Orders" })).toEqual({
      problem: "Type the threshold as a number, such as 50 or 1,000.",
    });
  },
);

it("says when the unit isn't the measure's", () => {
  expect(readThreshold("8%", { title: "Orders" })).toEqual({
    problem: "Orders isn’t a percentage. Type the number itself, such as 50 or 1,000.",
  });
  expect(readThreshold("$8", { title: "Refund rate", format: "percent" })).toEqual({
    problem: "Refund rate is a percentage. Type it as one, such as 2 or 2.5.",
  });
  expect(readThreshold("two", { title: "Refund rate", format: "percent" })).toEqual({
    problem: "Type the threshold as a percentage, such as 2 or 2.5.",
  });
});

it("asks for nothing while the box is empty", () => {
  expect(readThreshold("  ", { title: "Orders" })).toEqual({});
});
