import { expect, it } from "bun:test";
import { chosenDays, daysOf, loadedDays, placesIn, runsFor } from "./history-days.ts";

const keys = ["2026-01-01", "2026-01-02", "2026-01-04", "2026-01-05"];

it("uses only the requested partitions within a run, including its last day", () => {
  expect([...placesIn(keys, "2026-01-02", "2026-01-04")]).toEqual([1, 2]);
  expect([...placesIn(keys, "2026-01-03", "2026-01-03")]).toEqual([]);
  expect([...placesIn(keys, "2026-01-06", "2026-01-07")]).toEqual([]);
});

it("counts a day once per table even when ranges overlap or come in reverse order", () => {
  const loaded = loadedDays(keys, [
    [
      { startKey: "2026-01-04", endKey: "2026-01-09" },
      { startKey: "2025-12-31", endKey: "2026-01-04" },
    ],
    [{ startKey: "2026-01-01", endKey: "2026-01-02" }],
  ]);
  expect(loaded).toEqual([true, true, false, false]);
  expect(loadedDays(keys, [])).toEqual([false, false, false, false]);
  expect(chosenDays(keys, loaded, { load: "orders", reload: false })).toEqual({
    places: [2, 3],
    alreadyLoaded: 2,
  });
});

it("keeps the first twenty gaps and counts every day and run", () => {
  const dates = Array.from({ length: 90 }, (_, day) =>
    new Date(Date.UTC(2026, 0, day + 1)).toISOString().slice(0, 10),
  );
  const loaded = dates.map((_, at) => at % 3 === 2);
  const days = daysOf(dates, loaded, 5);
  expect(days.missingDays).toBe(60);
  expect(days.missing).toHaveLength(20);
  expect(days.missing.at(-1)).toEqual({ from: "2026-02-27", to: "2026-02-28" });
  const { places } = chosenDays(dates, loaded, { load: "orders", reload: false });
  expect(runsFor(places, 5)).toBe(30);
  expect(runsFor([], 5)).toBe(0);
  expect(runsFor([1, 2, 3, 7, 8], 2)).toBe(3);
});
