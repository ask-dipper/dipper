import { expect, test } from "bun:test";
import { cadenceAdvice } from "./cadence.ts";

const FAST = [
  "every_5_minutes",
  "every_15_minutes",
  "every_30_minutes",
  "hourly",
  "daily",
  "weekly",
];

test("recommends hourly for a source that may run faster, and says faster runs can overlap", () => {
  expect(FAST.map((cadence) => cadenceAdvice(FAST, cadence))).toEqual([
    "can_overlap",
    "can_overlap",
    "can_overlap",
    "recommended",
    undefined,
    undefined,
  ]);
});

test("recommends the fastest cadence of a source that runs hourly at most, or slower", () => {
  expect(cadenceAdvice(["hourly", "daily", "weekly"], "hourly")).toBe("recommended");
  expect(cadenceAdvice(["daily", "weekly"], "daily")).toBe("recommended");
  expect(cadenceAdvice(["daily", "weekly"], "weekly")).toBeUndefined();
});

test("says nothing of a cadence the source doesn't allow", () => {
  expect(cadenceAdvice(["daily", "weekly"], "hourly")).toBeUndefined();
  expect(cadenceAdvice([], "daily")).toBeUndefined();
});
