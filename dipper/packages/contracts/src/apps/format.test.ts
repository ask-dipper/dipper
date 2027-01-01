import { describe, expect, it } from "bun:test";
import { formatNumber, formatTick } from "./format.ts";

describe("formatTick", () => {
  it.each<[string, number[], string | undefined, string[]]>([
    ["small numbers", [0, 0.005, 0.01, 0.015], undefined, ["0", "0.005", "0.01", "0.015"]],
    ["small percents", [0, 0.0025, 0.005], "percent", ["0%", "0.25%", "0.5%"]],
    ["small amounts", [0, 0.02, 0.04], "currency", ["$0", "$0.02", "$0.04"]],
    ["shortened numbers", [1000, 1250, 1500], undefined, ["1K", "1.25K", "1.5K"]],
    ["numbers with one decimal", [100, 100.5, 101], undefined, ["100", "100.5", "101"]],
    ["sums that aren't exact", [0.1 + 0.2, -0], undefined, ["0.3", "0"]],
  ])("tells %s apart", (_name, ticks, format, said) => {
    expect(ticks.map((tick) => formatTick(tick, format))).toEqual(said);
  });
});

it("never writes a minus before zero", () => {
  expect([-0, -0.001, -5].map((value) => formatNumber(value))).toEqual(["0", "0", "-5"]);
});
