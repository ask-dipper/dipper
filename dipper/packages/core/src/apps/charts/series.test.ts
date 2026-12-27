import { expect, it } from "bun:test";
import type { Column } from "@dipper/contracts";
import { chartData } from "./series.ts";

const column = (name: string, type: Column["type"]): Column => ({
  name,
  title: name,
  shortTitle: name,
  type,
});

it("uses the first row per split for every measure and matches comparison categories by name", () => {
  let reads = 0;
  const row = (x: string, group: string | null, n: number) => ({
    x,
    get group() {
      reads++;
      return group;
    },
    n,
    doubled: n * 2,
  });
  const current = [row("a", "new", 1), row("a", "new", 2), row("a", null, 3), row("b", "new", 4)];
  const comparison = [row("b", "old", 5), row("a", null, 6), row("a", "new", 7)];
  const data = chartData(
    { x: "x", y: ["n", "doubled"] },
    {
      columns: [
        column("x", "string"),
        column("group", "string"),
        column("n", "number"),
        column("doubled", "number"),
      ],
      current: { rows: current, dates: null, truncated: false },
      comparison: {
        rows: comparison,
        compare: "previous_period",
        dates: { match: "in", periods: [{ first: "2026-12-01", last: "2026-12-07" }] },
        truncated: false,
      },
      note: "",
    },
    {},
  );
  expect(data?.series.map(({ splitValue }) => splitValue)).toEqual([
    "new",
    "new",
    "–",
    "–",
    "old",
    "old",
  ]);
  expect(data?.rows).toMatchObject([
    {
      label: "a",
      s0_0: 1,
      s0_1: 2,
      s1_0: 3,
      s2_0: null,
      s0_1_cmp: 14,
      s1_0_cmp: 6,
      s2_1_cmp: null,
    },
    { label: "b", s0_0: 4, s1_0: null, s2_0: null, s0_0_cmp: null, s2_1_cmp: 10 },
  ]);
  // Once to choose the series, then at most once to read all of a bucket's values.
  expect(reads).toBeLessThanOrEqual(2 * (current.length + comparison.length));
});
