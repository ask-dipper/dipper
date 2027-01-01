import { expect, it } from "bun:test";
import { bucketTimeX, dateOf } from "../x-model.ts";
import { markersNear } from "./near-markers.ts";

const marker = (id: string) => ({
  id,
  date: new Date(2026, 9, 14),
  icon: null,
  title: id,
  description: "Press",
});

/** Days from Oct 1, across a plot this wide. */
function plot(days: number, width: number) {
  const data = Array.from({ length: days }, (_, i) => ({ date: new Date(2026, 9, 1 + i) }));
  return { data, x: bucketTimeX(data, (row) => dateOf(row["date"]), width) };
}
const ids = (markers: readonly { id: string }[]) => markers.map(({ id }) => id);

it("reaches a marker's width on a crowded chart, and lists the nearest first", () => {
  const crowded = plot(90, 720);
  const marks = [
    { index: 10, markers: [marker("far")] },
    { index: 13, markers: [marker("sale"), marker("outage")] },
    { index: 15, markers: [marker("guide")] },
    { index: 30, markers: [marker("later")] },
  ];
  const { here, nearby } = markersNear(marks, crowded, 13);
  expect(ids(here)).toEqual(["sale", "outage"]);
  expect(ids(nearby)).toEqual(["guide", "far"]);
});

it("shows an event at every hour of its day", () => {
  const data = Array.from({ length: 48 }, (_, i) => ({ date: new Date(2026, 9, 14, i) }));
  const hours = { data, x: bucketTimeX(data, (row) => dateOf(row["date"]), 480) };
  const marks = [{ index: 0, markers: [marker("guide")] }];
  expect(ids(markersNear(marks, hours, 20).here)).toEqual(["guide"]);
  expect(markersNear(marks, hours, 30)).toEqual({ here: [], nearby: [] });
  expect(markersNear(marks, hours, 99)).toEqual({ here: [], nearby: [] });
});
