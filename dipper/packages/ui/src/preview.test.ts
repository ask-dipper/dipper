// What the page draws ahead of the server's answer is what the server then answers with.
import { expect, it } from "bun:test";
import { editedApp } from "@dipper/core";
import type { AppOp } from "@dipper/core/browser";
import { previewOp, withStandardSections } from "./client/layout/edit/preview.ts";

const FILE = `id: sales
title: Weekly sales
inputs:
  dates: { type: date_range, default: { operator: in_last, count: 6, unit: month, completed: true } }
datasets:
  kpis: { measures: [orders.revenue, orders.count], timeDimension: { dimension: orders.date, dateRange: $dates } }
callouts:
  - { id: on_rev, on: rev, text: Check with finance. }
  - { id: page, text: Draft. }
layout:
  - { id: top, type: section, title: Numbers, at: { x: 0, y: 0, w: 12, h: 6 } }
  - { id: rev, type: kpi, title: Revenue, at: { x: 0, y: 6, w: 4, h: 7 }, dataset: kpis, field: orders.revenue }
  - { id: ord, type: kpi, at: { x: 4, y: 6, w: 4, h: 7 }, dataset: kpis, field: orders.count }
  - { id: words, type: markdown, text: Net of returns., at: { x: 0, y: 13, w: 12, h: 8 } }
`;

const NOTE = { id: "note", type: "markdown", text: "" } as const;

const OPS: readonly AppOp[] = [
  { op: "component.update", id: "rev", set: { title: "Total" } },
  { op: "component.update", id: "rev", set: { title: null } },
  { op: "component.update", id: "rev", set: { sparkline: true } },
  { op: "component.add", component: NOTE },
  { op: "component.add", component: NOTE, at: { x: 0, y: 6, w: 12, h: 8 } },
  { op: "component.add", component: { id: "more", type: "section", title: "More" }, at: { y: 0 } },
  { op: "component.remove", id: "rev" },
  { op: "component.remove", id: "top" },
  { op: "layout.move", id: "ord", x: 0, y: 0 },
  { op: "layout.resize", id: "rev", w: 6, h: 10 },
  { op: "callout.add", callout: { id: "added", text: "Restated." } },
  { op: "callout.update", callout: "page", set: { text: "Final." } },
  { op: "callout.remove", callout: "page" },
];

it.each(OPS.map((op): [string, AppOp] => [JSON.stringify(op), op]))(
  "draws %s as the server leaves it, and changes nothing over it",
  (_, op) => {
    const before = editedApp(FILE);
    const answer = editedApp(FILE, op);
    expect(previewOp(before, op)).toEqual(withStandardSections(answer));
    expect(answer).not.toEqual(before);
    expect(previewOp(answer, op)).toBe(answer);
  },
);

it("leaves a change it can't work out to the server", () => {
  expect(previewOp(editedApp(FILE), { op: "input.remove", name: "dates" })).toBeUndefined();
});
