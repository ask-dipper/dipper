import { expect, it } from "bun:test";
import { memoryOrders } from "./store.ts";
import { ORDER_ANSWERS, orderOn, playOrders } from "./scenario.ts";
import { csvOf } from "./supplier.ts";

it("writes a file that no spreadsheet can be made to run", () => {
  expect(csvOf([{ sku: "=1+1", title: 'Big "blue", hoodie', note: "\t@SUM(A1)", cost: -4 }])).toBe(
    'sku,title,note,cost\r\n\'=1+1,"Big ""blue"", hoodie",\'\t@SUM(A1),-4',
  );
});

it("suggests whole packs", () => {
  // 14 days to arrive, 14 to spare and 28 to cover is 56, less the 10 there are.
  expect(orderOn("2026-11-18").suggested.quantity).toBe(48);
});

it("keeps an order's change only on top of the one before", async () => {
  expect(await playOrders(memoryOrders())).toEqual(ORDER_ANSWERS);
});
