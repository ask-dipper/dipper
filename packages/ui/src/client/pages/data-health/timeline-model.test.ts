import { expect, test } from "bun:test";
import {
  barsOf,
  durationInWords,
  lanesOf,
  placeOf,
  rangeOf,
  ticksOf,
  windowOf,
  type PastRun,
} from "./timeline-model.ts";

const at = (time: string) => Date.parse(`2026-11-21T${time}:00Z`);
const NOW = at("23:52");
const one = rangeOf("1h");
const three = rangeOf("3h");
const six = rangeOf("6h");
const day = rangeOf("24h");
const week = rangeOf("7d");
const run = (
  id: string,
  job: string,
  rest: Partial<PastRun> & Pick<PastRun, "status">,
): PastRun => ({
  id,
  job,
  queuedAt: "2026-11-21T22:50:00Z",
  ...rest,
});

test("looks back the range and a twelfth of it ahead", () => {
  const window = windowOf(six, NOW);
  expect(window).toEqual({ from: at("17:52"), to: at("23:52") + 30 * 60_000, now: NOW });
  expect(placeOf(window.from, window)).toBe(0);
  expect(placeOf(NOW, window)).toBeCloseTo(92.3, 1);
  expect(placeOf(window.from - 1, window)).toBe(0);
  expect(placeOf(window.to + 1, window)).toBe(100);
});

test("draws a run that ended as one bar, as long as it took", () => {
  const ended = run("a", "shopify_orders_dlt_load", {
    status: "failed",
    startedAt: "2026-11-21T22:50:05Z",
    endedAt: "2026-11-21T22:52:00Z",
  });
  expect(barsOf(ended, NOW)).toEqual([
    { key: "a", kind: "failed", from: at("22:50") + 5000, to: at("22:52"), run: ended },
  ]);
});

test("draws a long wait in the queue before the run, and a running one up to now", () => {
  const waited = run("b", "source_check", { status: "running", startedAt: "2026-11-21T23:47:00Z" });
  expect(barsOf(waited, NOW).map(({ kind, from, to }) => [kind, from, to])).toEqual([
    ["waiting", at("22:50"), at("23:47")],
    ["running", at("23:47"), NOW],
  ]);
});

test("draws a queued run as a wait up to now, and a run canceled in the queue as its wait", () => {
  expect(
    barsOf(run("c", "dbt_build", { status: "queued" }), NOW).map(({ kind, to }) => [kind, to]),
  ).toEqual([["waiting", NOW]]);
  const dropped = run("d", "dbt_build", { status: "canceled", endedAt: "2026-11-21T23:00:00Z" });
  expect(barsOf(dropped, NOW).map(({ kind, to }) => [kind, to])).toEqual([
    ["waiting", at("23:00")],
  ]);
});

const LOADS = [
  { name: "klaviyo_load", title: "Klaviyo", location: "ingestion", settings: [], schedules: [] },
  {
    name: "shopify_orders_dlt_load",
    title: "Shopify orders",
    location: "ingestion",
    settings: [],
    schedules: [],
    nextRunAt: "2026-11-22T00:07:00Z",
  },
];

test("gives the loads' lanes first, then other jobs, and leaves out a job with nothing to show", () => {
  const runs = [
    run("h", "shopify_orders_history", {
      status: "succeeded",
      startedAt: "2026-11-21T22:50:01Z",
      endedAt: "2026-11-21T23:40:00Z",
    }),
    run("o", "shopify_orders_dlt_load", {
      status: "succeeded",
      startedAt: "2026-11-21T22:50:02Z",
      endedAt: "2026-11-21T22:52:00Z",
    }),
  ];
  const lanes = lanesOf(runs, LOADS, windowOf(six, NOW));
  expect(lanes.map(({ job, title, bars, next }) => [job, title, bars.length, next])).toEqual([
    ["shopify_orders_dlt_load", "Shopify orders", 1, at("00:07") + 24 * 3_600_000],
    ["shopify_orders_history", "Shopify Orders History", 1, undefined],
  ]);
});

test("leaves out a next run past the window, and bars that ended before it", () => {
  const old = run("x", "klaviyo_load", {
    status: "succeeded",
    queuedAt: "2026-11-21T10:00:00Z",
    startedAt: "2026-11-21T10:00:01Z",
    endedAt: "2026-11-21T10:05:00Z",
  });
  const lanes = lanesOf([old], LOADS, { from: at("17:52"), to: at("23:55"), now: NOW });
  expect(lanes).toEqual([]);
});

test("ticks every ten minutes over one hour", () => {
  const window = windowOf(one, NOW);
  expect(window).toEqual({ from: at("22:52"), to: at("23:57"), now: NOW });
  expect(ticksOf(window, one, "America/New_York").map(({ label }) => label)).toEqual([
    "6 PM",
    "6:10",
    "6:20",
    "6:30",
    "6:40",
    "6:50",
  ]);
});

test("ticks each half hour over three hours", () => {
  const window = windowOf(three, NOW);
  expect(window).toEqual({ from: at("20:52"), to: at("23:52") + 15 * 60_000, now: NOW });
  expect(ticksOf(window, three, "America/New_York").map(({ label }) => label)).toEqual([
    "4 PM",
    "4:30",
    "5 PM",
    "5:30",
    "6 PM",
    "6:30",
    "7 PM",
  ]);
});

test("ticks whole hours of the client's day, every three over a day, and midnights over a week", () => {
  const zone = "America/New_York";
  expect(ticksOf(windowOf(six, NOW), six, zone).map(({ label }) => label)).toEqual([
    "1 PM",
    "2 PM",
    "3 PM",
    "4 PM",
    "5 PM",
    "6 PM",
    "7 PM",
  ]);
  expect(ticksOf(windowOf(day, NOW), day, zone).map(({ label }) => label)).toEqual([
    "9 PM",
    "12 AM",
    "3 AM",
    "6 AM",
    "9 AM",
    "12 PM",
    "3 PM",
    "6 PM",
  ]);
  expect(ticksOf(windowOf(week, NOW), week, zone).map(({ label }) => label)).toEqual([
    "Nov 15",
    "Nov 16",
    "Nov 17",
    "Nov 18",
    "Nov 19",
    "Nov 20",
    "Nov 21",
    "Nov 22",
  ]);
});

test.each([
  [40_000, "40 sec"],
  [130_000, "2 min 10 sec"],
  [120_000, "2 min"],
  [52 * 60_000 + 20_000, "52 min"],
  [3_900_000, "1 hr 5 min"],
  [7_200_000, "2 hr"],
])("says %i ms as %s", (milliseconds, words) => {
  expect(durationInWords(milliseconds)).toBe(words);
});
