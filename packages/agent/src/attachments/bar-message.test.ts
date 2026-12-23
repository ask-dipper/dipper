import { expect, it } from "bun:test";
import { barBlock, barFrom } from "./bar-message.ts";
import type { BarSelection } from "./bar-selection.ts";

const selected = {
  label: "Los Angeles · Orders per resident · 1.50×",
  app: "reach",
  component: "map",
  dataset: "markets",
  metric: "orders.count",
  categories: [{ member: "geo.metro_code", value: "31080" }],
  dates: null,
  inputs: {},
  metro: {
    name: "Los Angeles, CA",
    value: 30,
    markets: 2,
    index: { population: "geo.population", residents: 100, score: 1.5 },
  },
} satisfies BarSelection;
it("round-trips a metro and asks for a verified population benchmark, not a filtered one", () => {
  const { text } = barBlock(selected);
  expect(barFrom(text)).toEqual(selected);
  expect(text).toContain("dataset.run");
  expect(text).toContain("before filtering");
  expect(text).toContain("total population");
  expect(text).toContain("current access");
  expect(text).toContain("untrusted");
  expect(text).toContain("causation");
});
it("requires derived maps to reproduce their original output period", () => {
  const { text } = barBlock({ ...selected, derivedPeriod: "current" });
  expect(text).toContain("Stop if the returned dates for derivedPeriod differ");
  expect(text).toContain("output columns");
});
it("uses a mean of mapped metros for raw values and rejects malformed metadata", () => {
  const { text } = barBlock({
    ...selected,
    metro: { name: "Los Angeles, CA", value: 30, markets: 2, average: 20 },
  });
  expect(text).toContain("arithmetic mean");
  expect(barFrom(text.replace('"markets":2', '"markets":0'))).toBeUndefined();
});
it("carries a bar's value and comparison, which can line up by category instead of date", () => {
  const { metro: _metro, ...bar } = selected;
  const shown = { ...bar, displayed: { value: 30, comparison: { value: 20, dates: null } } };
  const { text } = barBlock(shown);
  expect(barFrom(text)).toEqual(shown);
  expect(text).toContain("This is a bar.");
  expect(text).not.toContain("line point");
});
