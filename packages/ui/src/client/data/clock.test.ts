import { expect, test } from "bun:test";
import { hourIn } from "./clock.ts";

test("the hour is the time zone's, not UTC's", () => {
  const now = new Date("2026-11-14T18:30:00Z");
  expect(hourIn("America/Los_Angeles", now)).toBe(10);
  expect(hourIn("Asia/Tokyo", now)).toBe(3);
});

test("midnight is hour 0", () => {
  expect(hourIn("UTC", new Date("2026-11-14T00:05:00Z"))).toBe(0);
});

test("without a time zone the hour is this browser's", () => {
  // Tests run in America/New_York.
  expect(hourIn(undefined, new Date("2026-11-14T18:30:00Z"))).toBe(13);
});
