import { expect, it } from "bun:test";
import type { Load, LoadSchedule } from "../loads/runner.ts";
import { healthOfAsset } from "./dagster.ts";

const now = new Date("2026-11-18T14:00:00Z");
const at = "2026-11-15T14:00:00Z";
const asset = {
  key: "raw/orders",
  kinds: ["dlt"],
  jobs: ["orders"],
  dependsOn: [],
  last: { at, run: "previous" },
};
const schedule = {
  name: "refresh",
  title: "Refresh",
  when: "Hourly",
  cron: "0 * * * *",
  on: false,
};

function health(schedules: LoadSchedule[]) {
  const load: Load = {
    name: "orders",
    title: "Orders",
    location: "ingestion",
    settings: [],
    schedules,
  };
  return healthOfAsset(asset, load, now);
}

it.each(["daily_audit", "weekly_audit"] as const)(
  "does not count an enabled %s while the refresh is off",
  (role) => {
    const audit = { ...schedule, name: role, role, on: true };
    const refresh = { ...schedule, role: "refresh" as const };
    expect(health([audit, refresh])).toEqual({ status: "stale", at, note: "Schedule is off" });
    expect(health([audit, { ...refresh, on: true }])).toEqual({ status: "fresh", at });
  },
);

it("preserves independent schedules and manual loads", () => {
  expect(health([schedule, { ...schedule, name: "custom", on: true }])).toEqual({
    status: "fresh",
    at,
  });
  expect(health([schedule])).toMatchObject({ status: "stale" });
  expect(health([])).toEqual({ status: "fresh", at });
});
