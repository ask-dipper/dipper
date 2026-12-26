import { it, expect } from "bun:test";
import { arrange } from "./arrange.ts";
import { initialLayout } from "./starter.ts";
import { addTile, foldDesk, moveTile, tidyDesk } from "./grid.ts";
import { Value } from "typebox/value";
import { HomeLayout, type HomeTile } from "./layout.ts";

const bird: HomeTile = { id: "bird", kind: "bird", x: 0, y: 0, w: 1, h: 1 };
const total: HomeTile = { id: "total", kind: "number", metric: "a.b", x: 0, y: 0, w: 2, h: 2 };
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
  const desk = [total, icon, far];
  expect(moveTile(desk, total, { x: 1 })).toEqual([{ ...total, x: 1 }, { ...icon, x: 3 }, far]);
  expect(moveTile(desk, icon, { x: 0 })).toEqual(desk);
  expect(moveTile(desk, total, { w: 3 })).toEqual([{ ...total, w: 3 }, { ...icon, x: 3 }, far]);
  expect(moveTile(desk, total, { x: 11, y: 5 })?.[0]).toEqual({ ...total, x: 10, y: 4 });
});

it("keeps the bird to one cell", () => {
  expect(moveTile([bird], bird, { w: 3, h: 2 })).toEqual([bird]);
  const layout = { ...initialLayout([], []), items: [bird] };
  const items = [{ id: "bird", x: 0, y: 0, w: 2, h: 2 }];
  expect(() => arrange(layout, { op: "place", items })).toThrow(/bird can be 1×1, not 2×2/);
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
  const folded = foldDesk([total, icon, { ...total, id: "two", x: 8, w: 4 }], 3);
  expect(folded.items).toHaveLength(3);
  expect(folded.items[0]).toEqual({ ...icon, x: 0, y: 0 });
  expect(folded.items.every(({ x, y, w, h }) => x + w <= 3 && y + h <= folded.rows)).toBe(true);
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

const wide: HomeTile = {
  id: "sales",
  kind: "component",
  app: "weekly-sales",
  component: "rev",
  x: 2,
  y: 0,
  w: 4,
  h: 3,
};
const spots = (items: readonly HomeTile[]) =>
  items.map(({ id, x, y, w, h }) => `${id} ${[x, y, w, h].join(",")}`);

it("places several items exactly where asked, where moves one by one would step aside", () => {
  const layout: HomeLayout = { ...initialLayout([], []), items: [total, wide] };
  const swap = [
    { id: "total", x: 4, y: 0 },
    { id: "sales", x: 0, y: 0 },
  ];
  const moved = swap.reduce((desk, to) => arrange(desk, { op: "move", ...to }), layout);
  expect(spots(moved.items)).toEqual(["total 6,0,2,2", "sales 0,0,4,3"]);
  const placed = arrange(layout, { op: "place", items: swap });
  expect(spots(placed.items)).toEqual(["total 4,0,2,2", "sales 0,0,4,3"]);
});

it("moves what a placed item lands on to the nearest free spot and leaves the rest", () => {
  const layout = { ...initialLayout([], []), items: [total, wide, { ...icon, x: 11, y: 5 }] };
  const items = [{ id: "total", x: 2, y: 0, w: 3, h: 1 }];
  expect(spots(arrange(layout, { op: "place", items }).items)).toEqual([
    "total 2,0,3,1",
    "sales 2,1,4,3",
    "one 11,5,1,1",
  ]);
});

it("refuses a placement it can't keep exactly and says why", () => {
  const folder: HomeTile = {
    ...{ id: "f", kind: "folder", name: "Reports", x: 11, y: 0, w: 1, h: 1 },
    inside: [{ id: "filed", kind: "app", target: "sales" }],
  };
  const layout = { ...initialLayout([], []), items: [total, wide, folder] };
  const place = (...items: { id: string; x: number; y: number; w?: number; h?: number }[]) =>
    arrange(layout, { op: "place", items });
  const at = { x: 0, y: 0 };
  expect(() => place({ id: "total", ...at }, { id: "sales", x: 1, y: 1 })).toThrow(
    /total and sales overlap/,
  );
  expect(() => place({ id: "total", ...at, w: 6 })).toThrow(/total can be 2×1 to 4×3/);
  expect(() => place({ id: "sales", x: 9, y: 0 })).toThrow(/sales.*12 columns/);
  expect(() => place({ id: "total", ...at }, { id: "total", x: 5, y: 0 })).toThrow(/total.*once/);
  expect(() => place({ id: "filed", ...at })).toThrow(/filed is in a folder/);
});
