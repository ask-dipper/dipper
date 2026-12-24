import { expect, it } from "bun:test";
import { rangeOf, ticksOf, windowOf } from "./timeline-model.ts";

const NOW = Date.parse("2026-11-12T09:20:00Z");

/** The ticks over the range that ends now, as the zone's own clock reads at each. */
function clocksAt(key: string, timezone: string): string[] {
  const range = rangeOf(key);
  const clock = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: timezone });
  return ticksOf(windowOf(range, NOW), range, timezone).map(({ at }) => clock.format(at));
}

it("puts each day's line at midnight, whatever the zone's offset", () => {
  for (const timezone of ["America/New_York", "Asia/Kolkata", "Asia/Kathmandu"]) {
    const clocks = clocksAt("7d", timezone);
    expect(clocks.length).toBeGreaterThanOrEqual(7);
    expect(new Set(clocks)).toEqual(new Set(["00:00"]));
  }
});

it("puts a day's ticks on whole hours in a zone off by part of an hour", () => {
  const range = rangeOf("24h");
  const labels = ticksOf(windowOf(range, NOW), range, "Asia/Kolkata").map(({ label }) => label);
  expect(labels).toEqual([
    "3 PM",
    "6 PM",
    "9 PM",
    "12 AM",
    "3 AM",
    "6 AM",
    "9 AM",
    "12 PM",
    "3 PM",
  ]);
  expect(clocksAt("6h", "Asia/Kathmandu").every((clock) => clock.endsWith(":00"))).toBe(true);
});
