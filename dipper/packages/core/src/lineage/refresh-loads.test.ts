// When a rule on a time of day is next due across a clock change, as Dipper Connectors' worked
// examples say (its tests/refresh_cases.json, "clocks skip the time" and "clocks repeat the time").
import { expect, it } from "bun:test";
import { dueAt } from "./refresh-loads.ts";

const timezone = "America/New_York";
const next = (at: string, now: string, weekdays?: readonly number[]) =>
  dueAt(at, weekdays, { now: () => new Date(now), timezone }).next;

it("moves a time the clocks skip to the first minute after", () => {
  expect(next("02:30", "2026-03-07T12:00:00.000Z").slice(0, 2)).toEqual([
    "2026-03-08T07:00:00.000Z",
    "2026-03-09T06:30:00.000Z",
  ]);
});

it("takes the second of a time the clocks repeat, once", () => {
  expect(next("01:30", "2026-10-31T12:00:00.000Z").slice(0, 2)).toEqual([
    "2026-11-01T06:30:00.000Z",
    "2026-11-02T06:30:00.000Z",
  ]);
});

it("keeps to the days picked", () => {
  expect(next("06:00", "2026-11-20T12:00:00.000Z", [1, 5])).toEqual([
    "2026-11-23T11:00:00.000Z",
    "2026-11-27T11:00:00.000Z",
    "2026-11-30T11:00:00.000Z",
  ]);
});
