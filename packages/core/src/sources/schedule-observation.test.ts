import { expect, it } from "bun:test";
import { runsAt } from "./schedule-observation.ts";

it("knows the cron line of any every-so-many-minutes cadence, with or without an offset", () => {
  expect(runsAt("every_5_minutes", "*/5 * * * *")).toBe(true);
  expect(runsAt("every_15_minutes", "7-59/15 * * * *")).toBe(true);
  expect(runsAt("every_30_minutes", "*/30 * * * *")).toBe(true);
  expect(runsAt("every_30_minutes", "12-59/30 * * * *")).toBe(true);
});

it("tells one cadence's cron line from another's", () => {
  expect(runsAt("every_30_minutes", "*/15 * * * *")).toBe(false);
  expect(runsAt("every_5_minutes", "*/50 * * * *")).toBe(false);
  expect(runsAt("hourly", "12 * * * *")).toBe(true);
  expect(runsAt("daily", "12 * * * *")).toBe(false);
  expect(runsAt("weekly", "0 6 * * 1")).toBe(true);
});

it("matches no cron line for a cadence it can't read", () => {
  expect(runsAt("monthly", "0 6 1 * *")).toBe(false);
});
