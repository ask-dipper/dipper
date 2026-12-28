import { expect, it } from "bun:test";
import { findLineageNodeId, resolveLineageNodeId } from "./graph.ts";
import type { LineageNode } from "./schema.ts";

const nodes: LineageNode[] = [
  {
    id: "raw:a",
    name: "orders",
    title: "Orders",
    layer: "raw",
    group: "A",
    load: "sync",
    dagster: { key: "a/orders" },
  },
  {
    id: "raw:b",
    name: "lines",
    title: "Lines",
    layer: "raw",
    group: "B",
    dagster: { key: "b/lines", job: "sync" },
  },
  { id: "cube:orders", name: "orders", title: "Sales", layer: "cube", group: "C" },
  { id: "model:first", name: "ORDERS", title: "Sales", layer: "model", group: "D" },
  { id: "model:second", name: "a/orders", title: "Sales", layer: "model", group: "E" },
];

it.each([
  ["raw:a", "raw:a"],
  ["a/orders", "raw:a"],
  ["orders", "cube:orders"],
  ["Orders", "model:first"],
  ["sales", "model:first"],
  ["a/ORDERS", "model:second"],
  ["unknown", undefined],
] as const)(
  "focuses %s by ID or key, then exact name, then folded name or title",
  (query, expected) => {
    expect(findLineageNodeId({ nodes }, query)).toBe(expected);
  },
);

it("focuses a raw table within its load or job before falling back to its first table", () => {
  const forTable = (table?: string) =>
    resolveLineageNodeId({ nodes }, { kind: "raw", load: "sync", table });
  expect(forTable("LINES")).toBe("raw:b");
  expect(forTable("missing")).toBe("raw:a");
  expect(forTable()).toBe("raw:a");
});
