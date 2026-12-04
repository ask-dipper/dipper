import { describe, expect, test } from "vitest";
import { daysIn, planOf, type Days } from "./history-days.ts";

/** A load with days from Jan 1 to Mar 31, 2026, seven a run, and two gaps not loaded. */
const DAYS: Days = {
  first: "2026-01-01",
  last: "2026-03-31",
  perRun: 7,
  loaded: 90 - 15,
  missingDays: 15,
  missing: [
    { from: "2026-01-01", to: "2026-01-10" },
    { from: "2026-02-27", to: "2026-03-03" },
  ],
};

describe("planOf", () => {
  test("loads only the days not loaded, one run per seven days of each gap", () => {
    expect(planOf(DAYS, { from: DAYS.first, to: DAYS.last }, false)).toEqual({
      days: 15,
      // Ten days take two runs, and five across the end of February take one.
      runs: 3,
      again: 0,
      skipped: 75,
      approximate: false,
    });
  });

  test("counts only the part of a gap inside the days asked for", () => {
    const plan = planOf(DAYS, { from: "2026-01-05", to: "2026-02-28" }, false);
    expect([plan.days, plan.runs, plan.skipped]).toEqual([8, 2, 47]);
  });

  test("loads every day asked for again with reload, as one span", () => {
    expect(planOf(DAYS, { from: "2026-01-01", to: "2026-01-31" }, true)).toEqual({
      days: 31,
      runs: 5,
      again: 21,
      skipped: 0,
      approximate: false,
    });
  });

  test("says the plan is the least it loads when load.history listed only some gaps", () => {
    const cut = { ...DAYS, loaded: DAYS.loaded - 4, missingDays: DAYS.missingDays + 4 };
    expect(planOf(cut, { from: DAYS.first, to: DAYS.last }, false).approximate).toBe(true);
    expect(planOf(cut, { from: DAYS.first, to: "2026-02-01" }, false).approximate).toBe(false);
    expect(planOf(cut, { from: DAYS.first, to: DAYS.last }, true).approximate).toBe(false);
  });
});

test("counts days across a change of clocks as calendar days", () => {
  // New York moves its clocks on March 8, 2026; days stay days.
  expect(daysIn({ from: "2026-03-01", to: "2026-03-31" })).toBe(31);
});
