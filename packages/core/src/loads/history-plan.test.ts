import { describe, expect, test } from "bun:test";
import { historyDaysIn, historyPlan } from "./history-plan.ts";
import type { HistoryDays } from "./history.ts";

/** A load with days from Jan 1 to Mar 31, 2026, seven a run, and two gaps not loaded. */
const DAYS: HistoryDays = {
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

describe("historyPlan", () => {
  test("loads only the days not loaded, one run per seven days of each gap", () => {
    expect(historyPlan(DAYS, { from: DAYS.first, to: DAYS.last }, false)).toEqual({
      days: 15,
      // Ten days take two runs, and five across the end of February take one.
      runs: 3,
      again: 0,
      skipped: 75,
      approximate: false,
    });
  });

  test("counts only the part of a gap inside the days asked for", () => {
    const plan = historyPlan(DAYS, { from: "2026-01-05", to: "2026-02-28" }, false);
    expect([plan.days, plan.runs, plan.skipped]).toEqual([8, 2, 47]);
  });

  test("loads every day asked for again with reload, as one span", () => {
    expect(historyPlan(DAYS, { from: "2026-01-01", to: "2026-01-31" }, true)).toEqual({
      days: 31,
      runs: 5,
      again: 21,
      skipped: 0,
      approximate: false,
    });
  });

  test("says the plan is the least it loads when load.history listed only some gaps", () => {
    const cut = { ...DAYS, loaded: DAYS.loaded - 4, missingDays: DAYS.missingDays + 4 };
    expect(historyPlan(cut, { from: DAYS.first, to: DAYS.last }, false).approximate).toBe(true);
    expect(historyPlan(cut, { from: DAYS.first, to: "2026-02-01" }, false).approximate).toBe(false);
    expect(historyPlan(cut, { from: DAYS.first, to: DAYS.last }, true).approximate).toBe(false);
  });
  test("keeps the reload run count exact and gives only known counts of already loaded days", () => {
    const cut = { ...DAYS, loaded: DAYS.loaded - 4, missingDays: DAYS.missingDays + 4 };
    const all = { from: DAYS.first, to: DAYS.last };
    const tail = { from: "2026-03-20", to: DAYS.last };
    expect(historyPlan(cut, all, true)).toMatchObject({ days: 90, runs: 13, again: 71 });
    expect(historyPlan(cut, tail, true)).toMatchObject({ days: 12, runs: 2, again: undefined });
    expect(historyPlan(cut, tail, false)).toMatchObject({ approximate: true, skipped: undefined });
  });
});

test("counts days across a change of clocks as calendar days", () => {
  // New York moves its clocks on March 8, 2026; days stay days.
  expect(historyDaysIn({ from: "2026-03-01", to: "2026-03-31" })).toBe(31);
});
