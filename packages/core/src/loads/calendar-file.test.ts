import { expect, it } from "bun:test";
import { readCalendar, writeCalendar } from "./calendar-file.ts";

const base = "sources.orders.schedule";
const hold = { pauseUntil: "2027-02-04T10:00:00Z" };

it("an audit-only hold can be resumed without leaving invalid empty audit settings", () => {
  const text = "sources:\n  orders:\n    schedule:\n      refresh: hourly # ours\n";
  const field = `${base}.audits.daily.calendar`;
  const changed = writeCalendar(text, field, {}, hold);
  expect(readCalendar(changed, field)).toEqual(hold);
  expect(writeCalendar(changed, field, hold, {})).toBe(text);
});

it("preserves an existing audit override and comments when the pause ends", () => {
  const text =
    'sources:\n  orders:\n    schedule:\n      refresh: hourly\n      audits:\n        daily:\n          at: "03:00" # fixed\n';
  const field = `${base}.audits.daily.calendar`;
  expect(writeCalendar(writeCalendar(text, field, {}, hold), field, hold, {})).toBe(text);
});

it("forks an inherited tab calendar without affecting the connection or another tab", () => {
  const text =
    'sources:\n  google_sheets:\n    budget:\n      schedule: {refresh: daily, at: "05:00", calendar: {zone: UTC}}\n      tables:\n        east: {range: A1}\n        west: {range: A1}\n';
  const connection = "sources.google_sheets.budget";
  const path = `${connection}.tables.east.schedule.calendar`;
  const result = writeCalendar(text, path, { zone: "UTC" }, hold);
  expect(readCalendar(result, path)).toEqual(hold);
  expect(readCalendar(result, `${connection}.tables.west.schedule.calendar`)).toEqual({
    zone: "UTC",
  });
  expect(result).toContain('"at":"05:00"');
});
