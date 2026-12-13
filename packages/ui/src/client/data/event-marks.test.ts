import type { DatasetResult, Event } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { eventMarks } from "./event-marks.ts";

const event = (id: string, start: string, end?: string): Event => ({
  id,
  type: "promotion",
  title: id,
  dates: end === undefined ? { start } : { start, end },
  added: { by: "maya@acme.com", at: "2026-01-01" },
});

/** Buckets as series.ts makes them from Cube's local times, labelled by their start. */
const bucketsAt = (starts: readonly string[]) =>
  starts.map((start) => ({ date: new Date(start), label: start }));

const WEEKS = bucketsAt([
  "2026-03-02T00:00:00.000",
  "2026-03-09T00:00:00.000",
  "2026-03-16T00:00:00.000",
]);
const DATES = { match: "in" as const, periods: [{ first: "2026-03-02", last: "2026-03-22" }] };

const placed = (
  events: Event[],
  rows = WEEKS,
  dates: DatasetResult["current"]["dates"] = DATES,
  granularity: string | undefined = "week",
) =>
  eventMarks(events, rows, dates, granularity).map((mark) => [
    rows[mark.index]?.label,
    mark.events.map((e) => e.id),
  ]);

describe("eventMarks", () => {
  it("puts each event on the bucket that holds its first day, several on one bucket together", () => {
    expect(
      placed([event("a", "2026-03-02"), event("b", "2026-03-15"), event("c", "2026-03-09")]),
    ).toEqual([
      ["2026-03-02T00:00:00.000", ["a"]],
      ["2026-03-09T00:00:00.000", ["b", "c"]],
    ]);
  });

  it("marks an event on the last bucket's days there, and none after the last bucket ends", () => {
    const events = [event("last-day", "2026-03-22"), event("planned", "2026-03-23")];
    expect(placed(events)).toEqual([["2026-03-16T00:00:00.000", ["last-day"]]]);
    // With no date filter, a future event is still after every bucket.
    expect(placed([event("next-year", "2027-03-01")], WEEKS, null)).toEqual([]);
  });

  it("clips to the earliest start and leaves the end open if any period does", () => {
    const dates: DatasetResult["current"]["dates"] = {
      match: "in",
      periods: [
        { first: "2026-03-17", last: "2026-03-18" },
        { first: "2026-03-10", last: null },
      ],
    };
    const events = [
      event("before", "2026-03-06"),
      event("overlap", "2026-03-02", "2026-03-11"),
      event("later", "2026-03-21"),
    ];
    expect(placed(events, WEEKS, dates)).toEqual([
      ["2026-03-09T00:00:00.000", ["overlap"]],
      ["2026-03-16T00:00:00.000", ["later"]],
    ]);
  });

  it("skips an event before the first bucket, and marks a range still going there", () => {
    expect(
      placed(
        [event("before", "2026-02-27"), event("still-going", "2026-02-25", "2026-03-03")],
        WEEKS,
        null,
      ),
    ).toEqual([["2026-03-02T00:00:00.000", ["still-going"]]]);
  });

  it("skips an event on days Cube returned no row for", () => {
    const gap = bucketsAt(["2026-03-02T00:00:00.000", "2026-03-16T00:00:00.000"]);
    expect(placed([event("in-the-gap", "2026-03-10")], gap)).toEqual([]);
    // A range over the gap goes on the next bucket that holds one of its days.
    expect(placed([event("across", "2026-03-10", "2026-03-17")], gap)).toEqual([
      ["2026-03-16T00:00:00.000", ["across"]],
    ]);
  });

  it("puts a day's event on that day's first hour, not its last", () => {
    const hours = bucketsAt(
      Array.from({ length: 24 }, (_, h) => `2026-03-10T${String(h).padStart(2, "0")}:00:00.000`),
    );
    expect(
      placed(
        [event("that-day", "2026-03-10"), event("next-day", "2026-03-11")],
        hours,
        null,
        "hour",
      ),
    ).toEqual([["2026-03-10T00:00:00.000", ["that-day"]]]);
  });

  it("ends a half-hour bucket half an hour on", () => {
    const halves = bucketsAt(["2026-03-10T23:00:00.000", "2026-03-10T23:30:00.000"]);
    // The next day starts when the last half hour ends, so its event has no bucket.
    expect(
      placed(
        [event("that-day", "2026-03-10"), event("next-day", "2026-03-11")],
        halves,
        null,
        "minute_30",
      ),
    ).toEqual([["2026-03-10T23:00:00.000", ["that-day"]]]);
  });

  it("keeps the original row index and date when an earlier row has no bucket", () => {
    const rows = [{ date: null, label: "No date" }, ...WEEKS];
    const [mark] = eventMarks([event("a", "2026-03-10")], rows, DATES, "week");
    expect(mark?.date).toBe(WEEKS[1]?.date);
    expect(mark?.index).toBe(2);
  });
});
