import { expect, it } from "bun:test";
import { startableOf } from "./jobs.ts";
import { scheduleOf } from "./schedules.ts";

const timer = {
  name: "orders_refresh_schedule",
  cronSchedule: "* * * * *",
  executionTimezone: "UTC",
  scheduleState: { id: "one", status: "RUNNING" },
  futureTicks: { results: [{ timestamp: 2_000_000_000 }] },
};

it("does not count a waiting audit as a start while the refresh switch is off", () => {
  const refresh = {
    ...timer,
    tags: [{ key: "analytics/schedule-role", value: "refresh" }],
    scheduleState: { ...timer.scheduleState, status: "STOPPED" },
  };
  const audit = {
    ...timer,
    name: "orders_weekly_audit_schedule",
    tags: [{ key: "analytics/schedule-role", value: "weekly_audit" }],
  };
  const { load } = startableOf(
    { name: "repo", location: { name: "ingestion" }, partitionSets: [] },
    { name: "orders_load", tags: [], schedules: [refresh, audit], solidHandles: [], runs: [] },
  );
  expect(load.nextRunAt).toBeUndefined();
  expect(load.schedules[1]?.on).toBe(true);
  expect(load.schedules[1]?.nextRunAt).toBeUndefined();
});

it("never presents a dependency check as an upcoming load", () => {
  const value = { after: ["invoices_load", "products_load"] };
  const calendar = { cron: "7 * * * *", zone: "UTC", value };
  const load = scheduleOf(
    { ...timer, tags: [{ key: "analytics/calendar", value: JSON.stringify(calendar) }] },
    "orders_load",
  );
  expect(load.calendar).toEqual(calendar);
  expect(load.when).toContain("invoices_load");
  expect(load.nextRunAt).toBeUndefined();
});

it("does not invent edit controls on externally managed schedules", () => {
  expect(scheduleOf(timer, "orders_load").calendar).toBeUndefined();
  expect(
    scheduleOf({ ...timer, tags: [{ key: "analytics/calendar", value: "bad" }] }, "orders_load")
      .calendar,
  ).toBeUndefined();
});

it("keeps unsupported external clocks readable without an editor that cannot open them", () => {
  for (const calendar of [
    { cron: "not a preset", zone: "UTC", value: {} },
    { cron: "7 * * * *", zone: "unknown", value: { pauseUntil: "2090-01-02T06:00:00Z" } },
  ]) {
    const schedule = scheduleOf(
      { ...timer, tags: [{ key: "analytics/calendar", value: JSON.stringify(calendar) }] },
      "orders_load",
    );
    expect(schedule.calendar).toBeUndefined();
    expect(schedule.on).toBe(true);
  }
});
it("keeps a preset editable after an expired hold splits the clock for daylight saving", () => {
  const calendar = {
    cron: "30 23 * * *",
    zone: "America/Santiago",
    value: { pauseUntil: "2020-01-02T06:00:00Z" },
  };
  const schedule = scheduleOf(
    {
      ...timer,
      cronSchedule: "['30 23 * 1-6 *', '30 23 * 7-12 *']",
      tags: [{ key: "analytics/calendar", value: JSON.stringify(calendar) }],
    },
    "orders_load",
  );
  expect(schedule.cron).toBe(calendar.cron);
});

it("lists a paused schedule's next eligible run instead of its next daemon tick", () => {
  const calendar = {
    cron: "7 * * * *",
    zone: "UTC",
    value: { pauseUntil: "2090-01-02T06:00:00Z" },
  };
  const shown = scheduleOf(
    {
      ...timer,
      cronSchedule: calendar.cron,
      tags: [{ key: "analytics/calendar", value: JSON.stringify(calendar) }],
    },
    "orders_load",
  );
  expect(shown.nextRunAt).toBe("2090-01-02T06:07:00.000Z");
  expect(shown.when).toContain("Paused");
});
