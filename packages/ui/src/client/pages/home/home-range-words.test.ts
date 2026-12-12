import type { HomeMetrics, HomeRange } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { comparedLabel, progressNote, rangeTitle } from "./home-range-words.ts";

const PERIOD: HomeMetrics["period"] = {
  current: { first: "2026-11-02", last: "2026-11-17" },
  previous: { first: "2026-10-12", last: "2026-10-27" },
};

const IN_PROGRESS: NonNullable<HomeMetrics["inProgress"]> = {
  unit: "week",
  days: { first: "2026-11-16", last: "2026-11-17" },
  compared: { first: "2026-10-26", last: "2026-10-27" },
};

describe("Home's words for its days", () => {
  it("names the last 7 completed days until a person chooses", () => {
    expect(rangeTitle({})).toBe("Last 7 completed days");
    expect(progressNote({})).toBeUndefined();
  });

  it("names completed weeks and months", () => {
    expect(rangeTitle({ range: { unit: "week", count: 4, current: false } })).toBe(
      "Last 4 completed weeks",
    );
    expect(rangeTitle({ range: { unit: "month", count: 1, current: false } })).toBe(
      "Last completed month",
    );
  });

  it("names the current week or month as so far, and says which days it has", () => {
    const range: HomeRange = { unit: "week", count: 2, current: true };
    const week = { range, inProgress: IN_PROGRESS };
    expect(rangeTitle(week)).toBe("Last 2 weeks and this week so far");
    expect(
      rangeTitle({ range: { unit: "month", count: 1, current: true }, inProgress: IN_PROGRESS }),
    ).toBe("Last month and this month so far");
    expect(progressNote(week)).toBe(
      "This week is in progress: Nov 16 – 17, 2026 so far, compared with Oct 26 – 27, 2026.",
    );
  });

  it("names only completed weeks on a week's first day, which has nothing so far", () => {
    expect(rangeTitle({ range: { unit: "week", count: 2, current: true } })).toBe(
      "Last 2 completed weeks",
    );
  });

  it("names the days the tiles are compared with", () => {
    expect(comparedLabel({ period: PERIOD })).toBe("vs. previous period, Oct 12 – 27, 2026");
  });
});
