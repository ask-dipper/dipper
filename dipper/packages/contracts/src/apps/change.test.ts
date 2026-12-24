import { expect, it } from "bun:test";
import { changeOf, columnAsSet } from "./change.ts";

const column = { name: "sales.net", title: "Net", type: "number", format: "currency" } as const;

it("gives a percent of the previous value, or points for a percent", () => {
  expect(changeOf(column, 112, 100)).toMatchObject({ text: "12%", direction: "up", amount: 12 });
  expect(changeOf({ ...column, format: "percent" }, 0.36, 0.374)).toMatchObject({
    text: "1.4 pts",
    direction: "down",
  });
});

it("reads good or bad by the measure's direction, which a component may set", () => {
  const verdict = (better: "higher" | "lower" | undefined, value: number) =>
    changeOf(columnAsSet(column, better === undefined ? {} : { better }), value, 100)?.verdict;
  expect(verdict("higher", 120)).toBe("good");
  expect(verdict("lower", 120)).toBe("bad");
  expect(verdict(undefined, 120)).toBe("neutral");
});

it("has no change from 0, from nothing, or too small to show", () => {
  expect(changeOf(column, 5, 0)).toBeNull();
  expect(changeOf(column, 5, null)).toBeNull();
  expect(changeOf({ ...column, better: "higher" }, 100.000_01, 100)).toMatchObject({
    direction: "none",
    verdict: "neutral",
  });
});
