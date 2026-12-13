import { expect, it } from "bun:test";
import { clientBlocks } from "./client-yaml.ts";

it("reads the original settings for a rollback, distinguishing an empty key from an absent one", () => {
  const blocks = clientBlocks(`sources:
  shopify:
  custom:
    tables:
      daily: { enabled: false, start: "0007" }
      hourly:
pipes:
  notes: [first, second]
`);
  const tables = ["sources", "custom", "tables"];
  expect(blocks.value(["sources", "shopify"])).toBeNull();
  expect(blocks.value([...tables, "daily"])).toEqual({ enabled: false, start: "0007" });
  expect(blocks.value([...tables, "hourly"])).toBeNull();
  expect(blocks.value([...tables, "missing"])).toBeUndefined();
  expect(blocks.value(["pipes", "notes"])).toEqual(["first", "second"]);
  expect(clientBlocks(undefined).value(tables)).toBeUndefined();
});

it("counts an empty source block as configured and lists its siblings in file order", () => {
  const text = `sources:
  shopify:
  bigquery:
    west:
      tables: { orders: {}, "2025": {} }
    east: {}
pipes:
  custom:
`;
  const blocks = clientBlocks(text);
  expect(blocks.has(["sources", "shopify"])).toBe(true);
  expect(blocks.has(["pipes", "custom"])).toBe(true);
  expect(blocks.has(["sources", "missing"])).toBe(false);
  expect(blocks.namesUnder(["sources", "shopify"])).toEqual([]);
  expect(blocks.namesUnder(["sources", "bigquery"])).toEqual(["west", "east"]);
  expect(blocks.namesUnder(["sources", "bigquery", "west", "tables"])).toEqual(["orders", "2025"]);
});

it.each([undefined, "", "sources: []", "sources: false"])(
  "finds no configured sources in %p",
  (text) => {
    const blocks = clientBlocks(text);
    expect(blocks.has(["sources", "shopify"])).toBe(false);
    expect(blocks.namesUnder(["sources"])).toEqual([]);
  },
);
