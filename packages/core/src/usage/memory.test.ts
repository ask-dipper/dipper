import { describe, expect, it } from "bun:test";
import { memoryUsage } from "./memory.ts";
import { playScenario } from "./scenario.ts";

/**
 * What every usage store answers for the scenario. The stack test holds Postgres to the same, and
 * to the daily totals only it keeps (SCENARIO_TOTALS).
 */
const ANSWERS = {
  firstNight: undefined,
  rerun: undefined,
  caughtUp: undefined,
  totalsOfOneDay: undefined,
  openedBefore: [
    { id: "weekly-sales", openedAt: "2026-11-17T09:30:00.000Z" },
    { id: "margins", openedAt: "2026-08-20T08:00:00.000Z" },
  ],
  // The rollup takes nothing from the 90 days that keep names.
  openedAfter: [
    { id: "weekly-sales", openedAt: "2026-11-17T09:30:00.000Z" },
    { id: "margins", openedAt: "2026-08-20T08:00:00.000Z" },
  ],
  // The run on 2026-11-20 forgot the days before 2026-08-22.
  openedAtEnd: [{ id: "weekly-sales", openedAt: "2026-11-20T01:00:00.000Z" }],
  openedLately: [{ id: "weekly-sales", openedAt: "2026-11-20T01:00:00.000Z" }],
  openedByMaya: [
    { id: "margins", openedAt: "2026-11-19T09:00:00.000Z" },
    { id: "weekly-sales", openedAt: "2026-11-18T07:00:00.000Z" },
  ],
};

describe("usage in memory", () => {
  it("answers the scenario", async () => {
    const usage = memoryUsage();
    expect(await playScenario(usage)).toEqual(ANSWERS);
    // The last rollup, on 2026-11-20, dropped the events of the days before 2026-08-22, as the
    // stack test finds in Postgres.
    expect(usage.events()).toHaveLength(13);
    expect(
      usage
        .events()
        .map(({ at }) => at)
        .toSorted()[0],
    ).toBe("2026-11-16T09:00:00.000Z");
  });
});
