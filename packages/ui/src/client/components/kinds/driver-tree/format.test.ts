import type { ResolvedDriverNode } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { cardAmount, formatSignedDelta } from "./format.ts";

type NumberFormat = ResolvedDriverNode["format"];

function nodeWith(format: NumberFormat): ResolvedDriverNode {
  return {
    id: "orders",
    node: { dataset: "orders", field: "orders.count" },
    depth: 0,
    status: "ready",
    direction: "up_is_good",
    current: null,
    prior: null,
    delta: null,
    pctChange: null,
    sentiment: "neutral",
    isPrimaryDriver: false,
    children: [],
    format,
  };
}

it.each<[string, NumberFormat, number, string, string | undefined]>([
  ["below 10,000 in full", undefined, 9_999, "9,999", undefined],
  ["from 10,000 shortened", undefined, 10_000, "10K", "10,000"],
  ["never shortening a percent", { style: "percent" }, 10_000, "1,000,000%", undefined],
  ["in full when told to", { compact: false }, 10_000, "10,000", undefined],
  ["in full below 1,000 even when told to shorten", { compact: true }, 500, "500", undefined],
])("writes a card's amount %s", (_rule, format, value, text, exact) => {
  expect(cardAmount(nodeWith(format), value)).toEqual({ text, exact });
});

it("writes a change with its sign, and nothing when there is no amount", () => {
  expect(cardAmount(nodeWith(undefined), -12_000, formatSignedDelta)).toEqual({
    text: "-12K",
    exact: "-12,000",
  });
  expect(cardAmount(nodeWith(undefined), null)).toBeUndefined();
});
