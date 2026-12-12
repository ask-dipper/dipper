import { expect, test } from "bun:test";
import { dayOf, sinceText } from "./when.ts";

// Friday, November 6, 2026, at 9:30 in the morning in New York.
const NOW = new Date("2026-11-06T14:30:00.000Z");
const NEW_YORK = "America/New_York";

const since = (at: string, timezone = NEW_YORK): string => sinceText(at, NOW, timezone);

test("says how long ago within the hour", () => {
  expect(since("2026-11-06T14:29:40.000Z")).toBe("just now");
  expect(since("2026-11-06T14:29:00.000Z")).toBe("1 minute ago");
  expect(since("2026-11-06T14:10:00.000Z")).toBe("20 minutes ago");
});

test("counts hours on the same day, then days, in the client's time zone", () => {
  expect(since("2026-11-06T11:30:00.000Z")).toBe("3 hours ago");
  // 11:30 PM on Thursday in New York, though it was already Friday in London.
  expect(since("2026-11-06T04:30:00.000Z")).toBe("yesterday");
  expect(since("2026-11-06T04:30:00.000Z", "Europe/London")).toBe("10 hours ago");
  expect(since("2026-11-03T15:00:00.000Z")).toBe("3 days ago");
});

test("names the day once it's a week or more ago, with the year when it isn't this one", () => {
  expect(since("2026-10-28T15:00:00.000Z")).toBe("Oct 28");
  expect(since("2025-12-02T15:00:00.000Z")).toBe("Dec 2, 2025");
});

test("says just now for a time a little ahead of the clock", () => {
  expect(since("2026-11-06T14:31:00.000Z")).toBe("just now");
});

test("names the day something happened on, in the client's time zone", () => {
  expect(dayOf("2026-01-01", NOW, NEW_YORK)).toBe("Jan 1");
  expect(dayOf("Unknown", NOW, NEW_YORK)).toBe("Unknown");
  expect(dayOf("2026-01-06T15:00:00.000Z", NOW, NEW_YORK)).toBe("Jan 6");
  expect(dayOf("2026-01-01T03:00:00.000Z", NOW, NEW_YORK)).toBe("Dec 31, 2025");
});
