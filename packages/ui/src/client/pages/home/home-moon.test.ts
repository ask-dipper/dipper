import { expect, test } from "bun:test";
import { moonPath, moonPhase } from "./home-moon.ts";

test.each([
  ["new", "2026-11-09T07:02:00Z", 0],
  ["first quarter", "2026-11-17T11:48:00Z", 0.25],
  ["full", "2026-11-24T14:53:00Z", 0.5],
  ["last quarter", "2026-12-01T06:09:00Z", 0.75],
])("the phase at a real %s moon is close to %s", (_name, at, phase) => {
  const off = Math.abs(moonPhase(new Date(at)) - phase);
  expect(Math.min(off, 1 - off)).toBeLessThan(0.03);
});

test.each([
  ["a new moon lights nothing", 0, "M0-10A10 10 0 0 1 0 10A10 10 0 0 0 0-10Z"],
  [
    "a waxing crescent lights a sliver on the right",
    0.125,
    "M0-10A10 10 0 0 1 0 10A7.07 10 0 0 0 0-10Z",
  ],
  ["a waxing gibbous bulges past the middle", 0.375, "M0-10A10 10 0 0 1 0 10A7.07 10 0 0 1 0-10Z"],
  ["a full moon lights the whole disc", 0.5, "M0-10A10 10 0 0 0 0 10A10 10 0 0 0 0-10Z"],
  [
    "a waning crescent lights a sliver on the left",
    0.875,
    "M0-10A10 10 0 0 0 0 10A7.07 10 0 0 1 0-10Z",
  ],
])("%s", (_name, phase, path) => {
  expect(moonPath(phase)).toBe(path);
});
