import { expect, it } from "bun:test";
import { readThreshold } from "./threshold.ts";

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
