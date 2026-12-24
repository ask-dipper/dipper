import { it, expect } from "bun:test";
import { arrange } from "./arrange.ts";
import { initialLayout } from "./starter.ts";
import { addTile, foldDesk, moveTile, tidyDesk } from "./grid.ts";
import { Value } from "typebox/value";
import { HomeLayout, type HomeTile } from "./layout.ts";

const bird: HomeTile = { id: "bird", kind: "bird", x: 0, y: 0, w: 2, h: 2 };
const icon: HomeTile = { id: "one", kind: "app", target: "sales", x: 2, y: 0, w: 1, h: 1 };

it("keeps existing qualified metric names longer than a shortcut nickname", () => {
  const metric =
    "international_direct_to_consumer_fulfillment_orders.average_hours_between_order_and_first_shipment_for_delivered_orders";
  const desk = initialLayout([], [metric]);
  expect(Value.Check(HomeLayout, desk)).toBe(true);
  expect(desk.items[0]).toMatchObject({ metric });
});

it("gives a phone the full row for each widget and a compact bird without changing saved sizes", () => {
  const layout = initialLayout([], ["orders.count", "orders.cogs"]);
  const before = structuredClone(layout.items);
  const { items } = foldDesk(layout.items, 3);
  expect(items[0]).toMatchObject({ kind: "bird", x: 0, y: 0, w: 3, h: 1 });
  expect(items.every(({ w }) => w === 3)).toBe(true);
  expect(layout.items).toEqual(before);
});

it("keeps gaps and moves only displaced tiles to their nearest free cell", () => {
  const far = { ...icon, id: "far", x: 11, y: 5 };
  const desk = [bird, icon, far];
  expect(moveTile(desk, bird, { x: 1 })).toEqual([{ ...bird, x: 1 }, { ...icon, x: 3 }, far]);
  expect(moveTile(desk, icon, { x: 0 })).toEqual(desk);
  expect(moveTile(desk, bird, { w: 3 })).toEqual([{ ...bird, w: 3 }, { ...icon, x: 3 }, far]);
  expect(moveTile(desk, bird, { x: 11, y: 5 })?.[0]).toEqual({ ...bird, x: 10, y: 4 });
});

it("refuses an addition to a full desk and never drops anything while tidying or folding", () => {
  const full = Array.from({ length: 72 }, (_, i) => ({
    ...icon,
    id: String(i),
    x: i % 12,
    y: Math.floor(i / 12),
  }));
  expect(addTile(full, bird)).toBeUndefined();
  expect(tidyDesk(full)).toHaveLength(72);
  const folded = foldDesk([bird, icon, { ...bird, id: "two", x: 8, w: 4 }], 3);
  expect(folded.items).toHaveLength(3);
  expect(folded.items[0]).toEqual({ ...icon, x: 0, y: 0 });
  expect(folded.items.every(({ x, y, w, h }) => x + w <= 3 && y + h <= folded.rows)).toBe(true);
});

it("keeps shortcuts in column order while tidying, and leaves a tidy desk alone", () => {
  const packed = Array.from({ length: 12 }, (_, i) => ({
    ...icon,
    id: String(i),
    x: Math.floor(i / 6),
    y: i % 6,
  }));
  expect(tidyDesk(packed)).toEqual(packed);
  const gap = packed.filter(({ id }) => id !== "2");
  expect(tidyDesk(gap).map(({ x, y }) => x * 6 + y)).toEqual(gap.map((_, i) => i));
});

it("uses the largest open space for a new widget and respects an explicit size", () => {
  const items = Array.from({ length: 48 }, (_, i) => ({
    ...icon,
    id: String(i),
    x: i % 12,
    y: Math.floor(i / 12),
  }));
  const layout = { ...initialLayout([], []), items };
  const item = { kind: "component", id: "sales", app: "weekly-sales", component: "rev" } as const;
  expect(arrange(layout, { op: "add", item }).items.at(-1)).toMatchObject({
    x: 0,
    y: 4,
    w: 4,
    h: 2,
  });
  expect(() => arrange(layout, { op: "add", item, w: 4, h: 3 })).toThrow(/no room/);
});

it("files a shortcut directly on a full desktop without displacing any neighbours", () => {
  const items = Array.from({ length: 72 }, (_, i) => ({
    ...icon,
    id: String(i),
    x: i % 12,
    y: Math.floor(i / 12),
  }));
  const layout = { ...initialLayout([], []), items };
  const item = { kind: "hub", id: "sales-hub", target: "sales" } as const;
  const filed = arrange(layout, { op: "add", item, into: "0" });
  expect(filed.items[0]).toMatchObject({ kind: "folder", inside: [{ id: "0" }, item] });
  expect(filed.items.slice(1)).toEqual(items.slice(1));
  expect(() => arrange(filed, { op: "add", item, into: "1" })).toThrow(/different ID/);
});
